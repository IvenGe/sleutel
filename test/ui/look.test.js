'use strict';
// How Sleutel looks: Settings › Appearance with its Accessibility rows (theme, contrast, motion, popups, the scroll on
// send), the selected and hovered rows of the light theme, small texts that can be read, General › Replies and This
// app, the toast above whatever is open, the question before a step that cannot be undone (ui/toast.js), and the ring
// that shows where the keyboard is in a menu and on a toast. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/look.test.js
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

const COMPUTER = { width: 1280, height: 860 }, PHONE = { width: 390, height: 844 };
let app, ui, page, phone;
before(async () => { app = await stack(); ui = await open(app, { viewport: COMPUTER }); page = ui.page; });
after(async () => { if (phone) await phone.close(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// The settings this browser keeps for the signed-in account, as core/storage.js names them.
const stored = (p = page) => p.evaluate(() => {
  const acct = localStorage.getItem('sleutel.account'), key = acct ? `sleutel.u.${acct}.settings.v1` : 'sleutel.settings.v1';
  return JSON.parse(localStorage.getItem(key));
});
// The settings the server keeps for this account, read as a device of Release 1 reads them (test/ui/sync-probe.js).
const serverSettings = () => probe.settingsOnServer(app);
async function until(what, fn, ms = 20000) {
  for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited for ' + what); await sleep(120); }
}
const openPage = (id, u = ui) => u.sl(t => window.__sl.openSettingsTab(t), id);
const note = (p = page) => p.evaluate(() => document.getElementById('setFootNote').textContent);
const attr = (name, p = page) => p.evaluate(n => document.documentElement.getAttribute(n), name);
const barColour = (p = page) => p.evaluate(() => document.querySelector('meta[name=theme-color]').content);
// A colour as the page draws it (a token resolves to rgb(...)).
const drawn = (value, p = page) => p.evaluate(v => { const i = document.createElement('i'); i.style.color = v; document.body.appendChild(i); const c = getComputedStyle(i).color; i.remove(); return c; }, value);
// The contrast of two colours as the page draws them (rgb(...)), by the sums of WCAG 2.
function contrast(a, b) {
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = s => { const [r, g, bl] = /rgba?\(([^)]+)\)/.exec(s)[1].split(/[ ,/]+/).filter(Boolean).map(Number); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(bl); };
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
// A choice of a group of choices in Settings (group: the id of the group, name: the choice).
const choose = (group, name, p = page) => p.locator('#' + group).getByRole('radio', { name, exact: true }).click();
const focused = (p = page) => p.evaluate(() => { const a = document.activeElement; return a ? a.id || a.getAttribute('aria-label') || a.tagName : null; });
// What a screen reader gets for the element a selector finds: its role, its name and its description, from the
// accessibility tree of the browser.
async function heard(selector, p = page) {
  const cdp = await p.context().newCDPSession(p);
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    const [n] = (await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false })).nodes;
    return { role: n.role ? n.role.value : '', name: n.name ? n.name.value : '', description: n.description ? n.description.value : '' };
  } finally { await cdp.detach().catch(() => {}); }
}
// The toast of ui/toast.js, shown from the page.
const toast = (text, p = page) => p.evaluate(async t => (await import('/app/ui/toast.js')).toast(t), text);
// Where the toast is and whether it is seen: its box, what holds it, and whether the element at its centre is the
// toast (elementFromPoint passes over an element without pointer events, so the toast takes them for the look). It
// is measured once it has slid into its place.
const toastSeen = async (p = page) => { await p.waitForFunction(() => document.getElementById('toast').getAnimations().length === 0); return p.evaluate(() => {
  const t = document.getElementById('toast'), r = t.getBoundingClientRect(), was = t.style.pointerEvents;
  t.style.pointerEvents = 'auto';
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  t.style.pointerEvents = was;
  return { on: t.classList.contains('is-on'), text: t.textContent, holder: t.parentElement.id || t.parentElement.tagName.toLowerCase(),
    seen: !!hit && t.contains(hit), role: t.getAttribute('role'), top: r.top, bottom: r.bottom, left: r.left, right: r.right, centre: r.left + r.width / 2 };
}); };
const box = (sel, p = page) => p.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; }, sel);
const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
// Closes what is open; the browser sends the close event of a dialog a moment later, and the focus goes back to what
// opened it then, so this waits for that moment too.
async function closeDialogs(u = ui) {
  await u.page.evaluate(async () => {
    const c = document.getElementById('confirm'); if (c.open) document.getElementById('cfNo').click();
    for (const d of document.querySelectorAll('dialog[open]')) d.close();
    document.getElementById('toast').classList.remove('is-on');
    await new Promise(r => setTimeout(r, 30));
  });
  await u.page.waitForFunction(() => !document.querySelector('dialog[open]'));
}
// A chat with a reply is open (the message box stands at the bottom, not in the middle of the start screen).
async function chatOpen(u = ui, text = 'hello') {
  if (await u.page.evaluate(() => !document.getElementById('main').classList.contains('is-home') && document.querySelector('.msg-assistant'))) return;
  await u.say('say: ' + text); await u.reply(new RegExp(text));
}

beforeEach(async () => { await closeDialogs(ui); if (phone) await closeDialogs(phone); });

test('Theme, contrast and motion apply at once and are saved, and the foot says so', async () => {
  await openPage('look');
  // The rows of Appearance and its Accessibility section, in their order, each with its line of description.
  const rows = await page.evaluate(() => [...document.querySelectorAll('#setLook .set-row, #setAccess .set-row')]
    .map(r => [r.querySelector('.set-row-name').textContent, r.querySelector('.set-row-desc').textContent]));
  assert.deepEqual(rows, [
    ['Theme', 'Dark, light, or the same as your device.'],
    ['Accent colour', 'The colour of buttons, links and marks.'],
    ['Font of replies', 'Serif reads like a book, sans-serif like a screen.'],
    ['Text size', 'Replies and the message box.'],
    ['Width of the chat', 'How wide the conversation runs on a large screen.'],
    ['Spacing', 'Room between messages and lines.'],
    ['Motion', 'Reduce animations and moving parts, or follow your device.'],
    ['Contrast', 'Stronger text and lines, or follow your device.'],
    ['Popups', 'Short messages at the edge of the screen go away by themselves, or stay until you close them.'],
    ['Scroll to the bottom on send', 'Jump to your new message when you send it; off keeps your place in the chat.'],
  ]);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#sec-look .set-section-title')].map(h => h.textContent)), ['Look', 'Accessibility']);
  // The three themes with their icons (moon, sun, monitor), and the accent colours as swatches named for screen readers.
  assert.deepEqual(await page.locator('#lookTheme [role=radio]').allTextContents(), ['Dark', 'Light', 'System']);
  assert.equal(await page.locator('#lookTheme [role=radio] svg').count(), 3);
  assert.deepEqual(await page.locator('#lookAccent [role=radio]').evaluateAll(b => b.map(x => x.getAttribute('aria-label'))), ['Gold', 'Blue', 'Green', 'Purple', 'Coral', 'Gray']);
  assert.equal(await page.locator('#lookAccent .look-swatch').count(), 6);
  assert.equal(await attr('data-theme'), 'dark');
  assert.equal(await barColour(), '#1b1a18');

  // Light: the page and the browser's bar change at once, the setting is kept here and on the server, the foot says so.
  await choose('lookTheme', 'Light');
  assert.equal(await attr('data-theme'), 'light');
  assert.equal(await barColour(), '#f4f3f0');
  assert.equal(await note(), 'Saved: Theme');
  assert.equal((await stored()).theme, 'light');
  await until('the server keeps the light theme', async () => (await serverSettings())?.theme === 'light');

  // More contrast: stronger small texts and lines, at once.
  const muted = await drawn('var(--muted)'), line = await drawn('var(--line)');
  await choose('lookContrast', 'More');
  assert.equal(await attr('data-contrast'), 'more');
  assert.equal(await drawn('var(--muted)'), 'rgb(75, 71, 64)');
  assert.notEqual(await drawn('var(--line)'), line);
  assert.notEqual(muted, 'rgb(75, 71, 64)');
  assert.equal(await note(), 'Saved: Contrast');
  assert.equal((await stored()).look.contrast, 'more');

  // Reduce motion: nothing moves (a switch no longer slides).
  const slides = () => page.evaluate(() => getComputedStyle(document.getElementById('lookScroll')).transitionDuration);
  assert.notEqual(await slides(), '0s');
  await choose('lookMotion', 'Reduce');
  assert.equal(await attr('data-motion'), 'reduce');
  assert.equal(await slides(), '0s');
  assert.equal(await note(), 'Saved: Motion');
  assert.equal((await stored()).look.motion, 'reduce');
  await until('the server keeps contrast and motion', async () => { const s = await serverSettings(); return s?.look?.contrast === 'more' && s.look.motion === 'reduce'; });

  // Undo puts Motion back: the page moves again, and the focus is on the choice that is made now.
  await page.click('#setUndo');
  assert.equal(await attr('data-motion'), null);
  assert.notEqual(await slides(), '0s');
  assert.equal((await stored()).look.motion, undefined);
  assert.equal(await focused(), 'lookMotion-on');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'System');

  // System follows the device: More contrast where the device asks for it, without the attribute.
  await choose('lookContrast', 'System');
  assert.equal(await attr('data-contrast'), null);
  assert.equal(await drawn('var(--muted)'), muted);
  await page.emulateMedia({ contrast: 'more' });
  assert.equal(await drawn('var(--muted)'), 'rgb(75, 71, 64)');
  await page.emulateMedia({ contrast: 'no-preference' });

  // Back to dark: nothing of the look is left in the settings that was not changed.
  await choose('lookTheme', 'Dark');
  assert.equal(await attr('data-theme'), 'dark');
  assert.equal(await barColour(), '#1b1a18');
  const s = await stored();
  assert.equal(s.theme, 'dark');
  assert.deepEqual(s.look || {}, {});

  // A start with Light kept is light from its first paint (the start script), before the app's modules have run.
  await choose('lookTheme', 'Light');
  await until('the server keeps the light theme', async () => (await serverSettings())?.theme === 'light');
  await closeDialogs();
  const MAIN = /\/app\/main\.js(\?|$)/;
  let release; const held = new Promise(r => { release = r; });
  const hold = async r => { await held; await r.continue(); };
  await page.route(MAIN, hold);
  await page.reload({ waitUntil: 'commit' });
  await page.waitForSelector('#app', { state: 'attached' });
  assert.deepEqual(await page.evaluate(() => ({ theme: document.documentElement.dataset.theme, bar: document.querySelector('meta[name=theme-color]').content, app: !!window.__sl })),
    { theme: 'light', bar: '#f4f3f0', app: false });
  release();
  await ui.ready();
  await page.unroute(MAIN, hold);
  await openPage('look');
  await choose('lookTheme', 'Dark');
  assert.equal(await attr('data-theme'), 'dark');
});

test('the light theme marks the selected chat and page with a fill', async () => {
  await chatOpen(ui, 'first');
  await page.click('#newChat');
  await ui.say('say: second'); await ui.reply(/second/);
  await openPage('look'); await choose('lookTheme', 'Light'); await closeDialogs();
  const fills = () => page.evaluate(() => {
    const items = [...document.querySelectorAll('#chatList .chat-item')], active = items.find(i => i.classList.contains('is-active'));
    const other = items.find(i => !i.classList.contains('is-active'));
    return { active: getComputedStyle(active).backgroundColor, side: getComputedStyle(document.querySelector('.side')).backgroundColor,
      other: other && getComputedStyle(other).backgroundColor, weight: getComputedStyle(active.querySelector('.chat-link')).fontWeight };
  });
  let f = await fills();
  assert.equal(f.side, 'rgb(233, 232, 227)');
  assert.equal(f.active, 'rgb(220, 218, 211)', 'the selected chat has the selection fill');
  assert.equal(f.weight, '500');
  assert.equal(f.other, 'rgba(0, 0, 0, 0)');
  // A chat under the pointer gets a lighter fill than the selected one.
  await page.locator('#chatList .chat-item:not(.is-active)').first().hover();
  f = await fills();
  assert.equal(f.other, 'rgba(0, 0, 0, 0.04)');
  // The selected Settings page as well.
  await openPage('general');
  const tab = await page.evaluate(() => ({ on: getComputedStyle(document.querySelector('#setTabs .set-tab.is-on')).backgroundColor, dialog: getComputedStyle(document.getElementById('settings')).backgroundColor }));
  assert.equal(tab.on, 'rgb(220, 218, 211)');
  assert.equal(tab.dialog, 'rgb(244, 243, 240)');
  // The dark theme keeps its look.
  await openPage('look'); await choose('lookTheme', 'Dark'); await closeDialogs();
  await page.mouse.move(700, 400);
  f = await fills();
  assert.equal(f.active, 'rgb(49, 47, 43)');
  await page.locator('#chatList .chat-item:not(.is-active)').first().hover();
  assert.equal((await fills()).other, 'rgb(38, 36, 33)');
  await page.mouse.move(700, 400);
});

test('no text is drawn in the faint colour', async () => {
  await chatOpen(ui);
  // Every text on the screen that is drawn, with its colour; the greyed-out pill keeps the faint colour on purpose.
  const faintTexts = () => page.evaluate(() => {
    const i = document.createElement('i'); i.style.color = 'var(--faint)'; document.body.appendChild(i);
    const faint = getComputedStyle(i).color; i.remove();
    const out = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) {
      const e = n.parentElement, text = n.textContent.trim();
      if (!text || !e || e.closest('.pill.is-off, script, style')) continue;
      if (!e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      if (getComputedStyle(e).color === faint) out.push(`${e.tagName.toLowerCase()}.${[...e.classList].join('.')}: ${text.slice(0, 40)}`);
    }
    return { faint, out, count: document.body.innerText.length };
  });
  const look = async where => { const r = await faintTexts(); assert.deepEqual(r.out, [], `${where}: text in ${r.faint}`); };
  for (const theme of ['Dark', 'Light']) {
    await openPage('look'); await choose('lookTheme', theme); await closeDialogs();
    // The sidebar (list heads, the line under your name, the hint of New chat), the reply with its usage line, the fine
    // print under the message box.
    assert.ok(await page.locator('.fineprint').isVisible());
    assert.ok(await page.locator('.msg-actions .usage').first().isVisible());
    await look(theme + ', the chat');
    // The model menu (the services as headings, lines under the models) and the + menu (its keyboard hint).
    await page.click('#modelBtn'); await page.waitForSelector('.menu');
    await look(theme + ', the model menu');
    await page.keyboard.press('Escape'); await page.waitForSelector('.menu', { state: 'detached' });
    await page.click('#attach'); await page.waitForSelector('.menu');
    await look(theme + ', the + menu');
    await page.keyboard.press('Escape'); await page.waitForSelector('.menu', { state: 'detached' });
    // Settings, on General and Appearance.
    await openPage('general'); await look(theme + ', General');
    await openPage('look'); await look(theme + ', Appearance');
    // With More contrast the small texts are stronger still, and none is faint.
    await choose('lookContrast', 'More'); await look(theme + ', Appearance with More contrast');
    await choose('lookContrast', 'System');
  }
  await choose('lookTheme', 'Dark');
});

test('a toast shows inside an open dialog, and above the composer on a computer, at the top on a phone', async () => {
  await chatOpen(ui);
  // On a computer, with no dialog open: in the page, centred, just above the message box, clear of Send.
  await toast('Saved to memory');
  let t = await toastSeen();
  const composer = await box('#composer');
  assert.equal(t.holder, 'body');
  assert.equal(t.role, 'status');
  assert.ok(t.seen && t.on);
  assert.ok(t.bottom <= composer.top - 6 && t.bottom >= composer.top - 30, `the toast (bottom ${t.bottom}) stands just above the message box (top ${composer.top})`);
  assert.ok(Math.abs(t.centre - COMPUTER.width / 2) < 2);
  assert.ok(!overlaps(t, await box('#send')));
  // Settings opens while it shows: it goes along into the dialog, and stays in sight.
  await openPage('general');
  t = await toastSeen();
  assert.equal(t.holder, 'settings');
  assert.ok(t.seen, 'the toast is seen over Settings');
  // One shown inside Settings: in the dialog, clear of its foot (Done, Undo and the note).
  await toast('Gemini (Google AI Studio) added. Pick it with the model button below the message box.');
  t = await toastSeen();
  assert.equal(t.holder, 'settings');
  assert.ok(t.seen);
  assert.ok(!overlaps(t, await box('#settings .dlg-foot')), 'the toast leaves the foot of Settings free');
  assert.equal(await page.locator('#toast').count(), 1);
  // Settings closes while it shows: it is back in the page, still in sight, above the message box.
  await closeDialogs().catch(() => {});
  await page.evaluate(async () => { (await import('/app/ui/toast.js')).toast('Link copied'); document.getElementById('settings').close(); });
  await page.waitForFunction(() => !document.getElementById('settings').open);
  t = await toastSeen();
  assert.equal(t.holder, 'body');
  assert.ok(t.on && t.seen);
  // The question before a step: a toast shown while it is open is seen above it.
  await page.evaluate(async () => { (await import('/app/ui/toast.js')).confirmDialog('Delete this chat?', 'It is removed.', 'Delete chat'); });
  await page.waitForFunction(() => document.getElementById('confirm').open);
  await toast('Copied');
  t = await toastSeen();
  assert.equal(t.holder, 'confirm');
  assert.ok(t.seen);
  await page.click('#cfNo');
  assert.equal((await toastSeen()).holder, 'body');

  // On a phone: at the top of the screen, clear of the message box, its pills and Send. Inside Settings, which fills the
  // screen, just under its head, so that Back, the name of the page and Close stay in sight; clear of its foot too.
  if (!phone) phone = await open(app, { viewport: PHONE, context: { hasTouch: true, isMobile: true } });
  await chatOpen(phone, 'phone');
  await toast('Saved to memory', phone.page);
  t = await toastSeen(phone.page);
  assert.equal(t.holder, 'body');
  assert.ok(t.seen && t.top >= 0 && t.top <= 24, `at the top (top ${t.top})`);
  assert.ok(t.right - t.left <= PHONE.width - 32 + 0.5);
  for (const sel of ['#composer', '#send']) assert.ok(!overlaps(t, await box(sel, phone.page)), 'clear of ' + sel);
  await openPage('look', phone);
  await toast('Gemini (Google AI Studio) added. Pick it with the model button below the message box.', phone.page);
  t = await toastSeen(phone.page);
  assert.equal(t.holder, 'settings');
  const head = await box('#settings .dlg-head', phone.page);
  assert.ok(t.seen && t.top >= head.bottom && t.top <= head.bottom + 16, `just under the head of Settings (top ${t.top}, head ${head.top}-${head.bottom})`);
  for (const sel of ['#setBack', '#setTitle', '#setClose', '#settings .dlg-foot']) assert.ok(!overlaps(t, await box(sel, phone.page)), 'clear of ' + sel);
});

test('a toast shown while Settings is open is seen, on a computer and on a phone', async () => {
  if (!phone) phone = await open(app, { viewport: PHONE, context: { hasTouch: true, isMobile: true } });
  for (const u of [ui, phone]) {
    await openPage('models', u);
    await toast('Gemini (Google AI Studio) added. Pick it with the model button below the message box.', u.page);
    const t = await toastSeen(u.page);
    assert.ok(t.on, 'the toast shows');
    assert.ok(t.seen, `the element at the centre of the toast is inside #toast (${u === ui ? 'computer' : 'phone'})`);
    // It is read out: it keeps its id and role=status, and the rest of the page under Settings does not hide it.
    assert.equal(t.role, 'status');
    assert.equal(await u.page.evaluate(() => !!document.getElementById('toast').closest('[inert]')), false);
    const ax = await u.page.locator('#toast').ariaSnapshot();
    assert.match(ax, /status/);
    assert.match(ax, /Gemini \(Google AI Studio\) added/);
  }
});

test('Popups: Stay until closed keeps a toast with a close button', async () => {
  await chatOpen(ui);
  await openPage('look');
  assert.equal(await page.locator('#lookPopups').inputValue(), 'auto');
  assert.deepEqual(await page.locator('#lookPopups option').allTextContents(), ['Go away by themselves', 'Stay until closed']);
  await page.selectOption('#lookPopups', 'stay');
  assert.equal(await note(), 'Saved: Popups');
  assert.equal((await stored()).look.popups, 'stay');
  await closeDialogs();

  // It stays, with a close button, until it is closed or replaced.
  await page.focus('#input');
  await toast('Link copied');
  await sleep(5000);
  let t = await toastSeen();
  assert.ok(t.on, 'the toast stays');
  assert.equal(t.text, 'Link copied');
  const x = page.getByRole('button', { name: 'Close message' });
  assert.equal(await x.count(), 1);
  assert.equal(await page.evaluate(() => document.querySelector('#toast .toast-x').closest('#toast') !== null), true);
  // Another one takes its place: one toast at a time.
  await toast('Saved to memory');
  assert.equal((await toastSeen()).text, 'Saved to memory');
  assert.equal(await page.locator('.toast').count(), 1);
  // Closed with the keyboard: the focus goes back to where it was.
  await x.focus(); await page.keyboard.press('Enter');
  t = await toastSeen();
  assert.equal(t.on, false);
  assert.equal(await focused(), 'input');
  // In Settings, it can be closed there too.
  await openPage('look');
  await toast('Forgotten');
  await page.getByRole('button', { name: 'Close message' }).click();
  assert.equal((await toastSeen()).on, false);

  // Go away by themselves: 3.2 s, or 4.5 s for a text over 60 characters; no close button.
  await page.selectOption('#lookPopups', 'auto');
  assert.equal((await stored()).look?.popups, undefined);
  await closeDialogs();
  await toast('Copied');
  assert.equal(await page.getByRole('button', { name: 'Close message' }).count(), 0);
  await sleep(2600); assert.ok((await toastSeen()).on, 'still there after 2.6 s');
  await sleep(1100); assert.equal((await toastSeen()).on, false, 'gone after 3.2 s');
  await toast('Gemini (Google AI Studio) added. Pick it with the model button below the message box.');
  await sleep(3700); assert.ok((await toastSeen()).on, 'a long text is still there after 3.7 s');
  await sleep(1100); assert.equal((await toastSeen()).on, false, 'and gone after 4.5 s');
});

// The close button of a toast that stays is reached with Tab. The toast has the colours of the page the other way
// round, so the accent ring of the focus is faint on it (1.8:1 in the dark theme): its ring reaches 3:1 on the toast.
test('the close button of a toast that stays has a ring that can be seen on the toast, in both themes', async () => {
  await chatOpen(ui);
  const ring = () => page.evaluate(() => {
    const x = document.activeElement, s = getComputedStyle(x);
    return { visible: x.matches('.toast-x:focus-visible'), style: s.outlineStyle, width: s.outlineWidth, colour: s.outlineColor, toast: getComputedStyle(x.closest('.toast')).backgroundColor };
  });
  try {
    for (const theme of ['Dark', 'Light']) {
      await openPage('look'); await choose('lookTheme', theme); await page.selectOption('#lookPopups', 'stay'); await closeDialogs();
      await page.focus('#input');
      await toast('Link copied');
      for (let i = 0; i < 30 && !(await page.evaluate(() => document.activeElement.matches('.toast-x'))); i++) await page.keyboard.press('Tab');
      const r = await ring();
      assert.deepEqual([r.visible, r.style, r.width], [true, 'solid', '2px'], `${theme}: ${JSON.stringify(r)}`);
      assert.ok(contrast(r.colour, r.toast) >= 3, `${theme}: the ring ${r.colour} on the toast ${r.toast} is ${contrast(r.colour, r.toast).toFixed(2)}:1`);
      await page.keyboard.press('Enter');
      assert.equal((await toastSeen()).on, false);
    }
  } finally { await openPage('look'); await page.selectOption('#lookPopups', 'auto'); await choose('lookTheme', 'Dark'); await closeDialogs(); }
});

// A toast that comes while the close button of the one before has the focus takes its place with a close button of its
// own: the focus goes there, not to the top of the page, and Enter closes the new one and gives the focus back to where
// it was before the first toast.
test('a new toast that stays keeps the focus on its close button when the one before had it', async () => {
  await chatOpen(ui);
  try {
    await openPage('look'); await page.selectOption('#lookPopups', 'stay'); await closeDialogs();
    await page.focus('#input');
    await toast('Link copied');
    await page.getByRole('button', { name: 'Close message' }).focus();
    await toast('Saved to memory');
    assert.deepEqual(await page.evaluate(() => { const a = document.activeElement, t = a.closest('#toast'); return [a.getAttribute('aria-label'), t ? t.textContent : null]; }),
      ['Close message', 'Saved to memory']);
    await page.keyboard.press('Enter');
    assert.equal((await toastSeen()).on, false);
    assert.equal(await focused(), 'input');
  } finally { await openPage('look'); await page.selectOption('#lookPopups', 'auto'); await closeDialogs(); }
});

test('Scroll to the bottom on send: off keeps the place in the chat', async () => {
  // A chat longer than the screen.
  await page.click('#newChat');
  await ui.say('say: ' + 'A line of text that makes the chat long. '.repeat(260)); await ui.reply(/makes the chat long/);
  const where = () => page.evaluate(() => { const s = document.getElementById('scroll'); return { top: s.scrollTop, fromEnd: s.scrollHeight - s.clientHeight - s.scrollTop, long: s.scrollHeight > s.clientHeight * 2 }; });
  assert.ok((await where()).long);
  await openPage('look');
  const sw = page.getByRole('switch', { name: 'Scroll to the bottom on send' });
  assert.equal(await sw.isChecked(), true);
  await sw.click();
  assert.equal(await note(), 'Saved: Scroll to the bottom on send');
  assert.equal((await stored()).look.scrollOnSend, false);
  await closeDialogs();

  // Off: reading higher up in the chat and sending keeps that place. While the reply is written the thread is busy.
  await page.evaluate(() => { document.getElementById('scroll').scrollTop = 0; });
  await ui.say('slow: one two three four five six seven eight');
  await page.waitForFunction(() => document.getElementById('thread').getAttribute('aria-busy') === 'true');
  await ui.reply(/eight/);
  assert.equal(await page.evaluate(() => document.getElementById('thread').getAttribute('aria-busy')), 'false');
  assert.ok((await where()).top < 40, 'the place in the chat is kept');

  // On (the default): sending goes down to the new message.
  await openPage('look');
  await sw.click();
  assert.equal((await stored()).look?.scrollOnSend, undefined);
  await closeDialogs();
  await page.evaluate(() => { document.getElementById('scroll').scrollTop = 0; });
  await ui.say('say: down'); await ui.reply(/down/);
  assert.ok((await where()).fromEnd < 80, 'sending scrolls to the bottom');
});

test('General › Replies: three rows that save as they change', async () => {
  await openPage('general');
  const rows = await page.evaluate(() => [...document.getElementById('ss-fMax').closest('.set-section').querySelectorAll('.set-row')]
    .map(r => [r.querySelector('.set-row-name').textContent, r.querySelector('.set-row-desc').textContent, r.querySelector('input').id]));
  assert.deepEqual(rows, [
    ['Name chats automatically', 'One small extra request names each new chat after its first reply.', 'fTitles'],
    ['Longest Claude reply, in tokens', 'Room for Claude to think and answer; other models use their own limit.', 'fMax'],
    ['Ask models to name the files they write', 'Files in a reply get their own Download button: Word, PDF, PowerPoint, Excel.', 'fFiles'],
  ]);
  assert.equal(await page.evaluate(() => document.getElementById('ss-fMax').textContent), 'Replies');
  // Each control is named by its row and described by its line.
  const titles = page.getByRole('switch', { name: 'Name chats automatically' }), files = page.getByRole('switch', { name: 'Ask models to name the files they write' });
  const max = page.getByRole('spinbutton', { name: 'Longest Claude reply, in tokens' });
  assert.equal(await titles.getAttribute('id'), 'fTitles');
  assert.equal(await files.getAttribute('id'), 'fFiles');
  assert.equal(await max.getAttribute('id'), 'fMax');
  assert.equal(await titles.getAttribute('aria-describedby'), 'fTitles-d');
  // A switch saves when it changes, a number when typing stops or Enter is pressed.
  const was = await stored();
  await titles.click();
  assert.equal(await note(), 'Saved: Name chats automatically');
  assert.equal((await stored()).autoTitle, !was.autoTitle);
  await max.fill('4096'); await max.press('Enter');
  assert.equal(await note(), 'Saved: Longest Claude reply');
  assert.equal((await stored()).maxTokens, 4096);
  await files.click();
  assert.equal(await note(), 'Saved: Ask models to name the files they write');
  assert.equal((await stored()).fileHint, !was.fileHint);
  await until('the server keeps the three', async () => { const s = await serverSettings(); return s && s.maxTokens === 4096 && s.autoTitle === !was.autoTitle && s.fileHint === !was.fileHint; });
  // As they were.
  await titles.click(); await files.click(); await max.fill(String(was.maxTokens)); await max.press('Enter');
  const now = await stored();
  assert.deepEqual([now.autoTitle, now.fileHint, now.maxTokens], [was.autoTitle, was.fileHint, was.maxTokens]);
});

test('Install is on General only while Sleutel is not installed', async () => {
  await openPage('general');
  const section = () => page.evaluate(() => { const b = document.getElementById('setInstall'), s = b && b.closest('.set-section'); return s && !s.hidden && s.getClientRects().length ? [s.querySelector('.set-section-title').textContent, ...[...s.querySelectorAll('.set-row')].map(r => r.innerText.replace(/\s+/g, ' ').trim())] : null; });
  assert.deepEqual(await section(), ['This app', 'Install as an app Sleutel opens in its own window and also works without a connection. Install']);
  assert.equal(await page.getByRole('button', { name: 'Install', exact: true }).getAttribute('id'), 'installApp');
  // Not on Appearance any more.
  await openPage('look');
  assert.equal(await page.locator('#sec-look').getByRole('button', { name: /Install/ }).count(), 0);
  // Once installed (from this tab), the row goes, and with it the section.
  await openPage('general');
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await until('the toast says so', async () => (await toastSeen()).text === 'Sleutel is installed');
  assert.equal(await section(), null);
  assert.equal(await page.locator('#installApp').count(), 0);
  // Sleutel opened as an installed app has no Install either.
  const installed = await open(app, { viewport: COMPUTER });
  try {
    await installed.page.addInitScript(() => { const mm = window.matchMedia.bind(window); window.matchMedia = q => (/display-mode:\s*standalone/.test(q) ? Object.assign(mm('(min-width:0px)'), { media: q }) : mm(q)); });
    await installed.reload();
    await openPage('general', installed);
    assert.equal(await installed.page.locator('#installApp').count(), 0);
    assert.equal(await installed.page.evaluate(() => !!document.getElementById('setInstall').closest('.set-section').hidden), true);
  } finally { await installed.close(); }
  await ui.reload();
});

test('confirmDialog: danger makes the button red, alt resolves alt, Esc resolves false and the focus starts on Cancel', async () => {
  // Asks through ui/toast.js; the answer lands in window.__answer.
  const ask = (...args) => page.evaluate(a => { window.__answer = undefined; import('/app/ui/toast.js').then(m => m.confirmDialog(...a)).then(v => { window.__answer = v; }); }, args);
  const asked = () => page.waitForFunction(() => document.getElementById('confirm').open);
  const answer = async () => { await page.waitForFunction(() => window.__answer !== undefined); return page.evaluate(() => window.__answer); };
  const state = () => page.evaluate(() => {
    const y = document.getElementById('cfYes'), a = document.getElementById('cfAlt'), n = document.getElementById('cfNo'), d = document.getElementById('confirm');
    return { red: y.classList.contains('btn-danger-solid'), primary: y.classList.contains('btn-primary'), yes: y.textContent, no: n.textContent,
      alt: a.hidden ? null : a.textContent, modal: d.matches(':modal'), focus: document.activeElement.id, order: [...d.querySelectorAll('.dlg-foot button')].filter(b => !b.hidden).map(b => b.id) };
  });

  // A step that cannot be undone: a red button, the focus on Cancel, and Esc is Cancel. The focus goes back to what asked.
  await page.focus('#input');
  await ask('Delete this chat?', 'It is removed from this browser.', 'Delete chat'); await asked();
  assert.deepEqual(await state(), { red: true, primary: false, yes: 'Delete chat', no: 'Cancel', alt: null, modal: true, focus: 'cfNo', order: ['cfNo', 'cfYes'] });
  await page.keyboard.press('Escape');
  assert.equal(await answer(), false);
  assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false);
  assert.equal(await focused(), 'input');
  // Enter on the focused Cancel does nothing harmful.
  await ask('Delete this chat?', 'It is removed.', 'Delete chat'); await asked();
  await page.keyboard.press('Enter');
  assert.equal(await answer(), false);

  // A step that can be undone keeps the accent; its button says yes.
  await ask('Share this chat?', 'Anyone with the link can read it.', 'Share'); await asked();
  assert.equal((await state()).red, false); assert.equal((await state()).primary, true);
  await page.click('#cfYes');
  assert.equal(await answer(), true);

  // The first verb decides, unless danger is given.
  for (const [action, red, opts] of [['Remove', true], ['Forget everything', true], ['Reset workspace', true], ['Sign out', true], ['Stop all', true],
    ['Clear', true], ['Turn encryption off', true], ['Turn off', true], ['Discard', true], ['Delete', false, { danger: false }], ['Remove agent', true, { danger: true }],
    ['Save', false], ['Turn on', false], ['Restore', false], ['Share', false]]) {
    await ask('Sure?', 'A line.', action, opts); await asked();
    assert.equal((await state()).red, red, action);
    await page.click('#cfNo');
    assert.equal(await answer(), false);
  }

  // alt: a second way out, before Cancel, which answers 'alt'; gone again afterwards.
  await ask('Replace the file?', 'A file with this name is already there.', 'Replace', { alt: 'Keep both' }); await asked();
  let s = await state();
  assert.equal(s.alt, 'Keep both'); assert.deepEqual(s.order, ['cfAlt', 'cfNo', 'cfYes']); assert.equal(s.focus, 'cfNo');
  await page.click('#cfAlt');
  assert.equal(await answer(), 'alt');
  assert.equal(await page.evaluate(() => document.getElementById('cfAlt').hidden), true);

  // cancel: another name for Cancel, while the question is open.
  await ask('Discard your changes?', 'What you typed is lost.', 'Discard', { cancel: 'Keep editing' }); await asked();
  s = await state();
  assert.equal(s.no, 'Keep editing'); assert.equal(s.red, true);
  await page.keyboard.press('Escape');
  assert.equal(await answer(), false);
  assert.equal(await page.evaluate(() => document.getElementById('cfNo').textContent), 'Cancel');

  // Over Settings: Esc answers the question and leaves Settings open.
  await openPage('general');
  await ask('Remove this file?', 'It is no longer searched.', 'Remove'); await asked();
  await page.keyboard.press('Escape');
  assert.equal(await answer(), false);
  assert.deepEqual(await page.evaluate(() => [document.getElementById('confirm').open, document.getElementById('settings').open]), [false, true]);
  await closeDialogs();

  // A question that comes while another is open ends that one as Cancel.
  await ask('Delete this chat?', 'It is removed.', 'Delete chat'); await asked();
  const first = page.evaluate(() => new Promise(r => { const t = setInterval(() => { if (window.__answer !== undefined) { clearInterval(t); r(window.__answer); } }, 20); }));
  await page.evaluate(() => { window.__second = undefined; import('/app/ui/toast.js').then(m => m.confirmDialog('Sign out?', 'A line.', 'Sign out')).then(v => { window.__second = v; }); });
  assert.equal(await first, false);
  await asked();
  assert.equal((await state()).yes, 'Sign out');
  await page.click('#cfYes');
  await page.waitForFunction(() => window.__second === true);

  // The chat menu's Delete is red, and since UX-FEATURES it asks nothing: the chat goes at once, and Undo in the toast
  // keeps it, as Cancel of the question did.
  await chatOpen(ui);
  // The chat opened here is new (Sign out above leaves the start screen), and it is named after its first reply
  // (chat/send.js nameChat): its name is read once that is done, as Undo brings the chat back as it is by then.
  await page.waitForFunction(() => (document.querySelector('#chatList .chat-item.is-active .chat-link') || {}).textContent === 'Test chat', null, { timeout: 15000 });
  const title = await page.evaluate(() => document.querySelector('#chatList .chat-item.is-active .chat-link').textContent);
  await page.locator('#chatList .chat-item.is-active .chat-more').click();
  const del = page.getByRole('menuitem', { name: /^Delete/ });
  assert.equal(await del.evaluate(b => b.classList.contains('is-danger')), true);
  await del.click();
  await page.waitForSelector('#toast.is-on .toast-undo');
  assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false);
  await page.click('#toast .toast-undo');
  assert.equal(await page.evaluate(() => document.querySelector('#chatList .chat-item.is-active .chat-link').textContent), title);
});

// The focus starts on Cancel, so a screen reader reads the question as the focus enters it: its title and, as its
// description, the text that says what goes and what stays. Without that text the person hears only 'Delete this task?'.
test('the question is read out whole: its title names it and its text describes it', async () => {
  const text = '“Morning check” and what it should do are removed from the server. The chat with its results stays.';
  await page.focus('#input');
  const answer = page.evaluate(t => import('/app/ui/toast.js').then(m => m.confirmDialog('Delete this task?', t, 'Delete task')), text);
  await page.waitForFunction(() => document.getElementById('confirm').open);
  assert.deepEqual(await heard('#confirm'), { role: 'dialog', name: 'Delete this task?', description: text });
  assert.equal(await focused(), 'cfNo');
  await page.keyboard.press('Escape');
  assert.equal(await answer, false);
  assert.equal(await focused(), 'input');
});

test('on a phone an open Settings page shows its name once, and keyboard hints are left out', async () => {
  if (!phone) phone = await open(app, { viewport: PHONE, context: { hasTouch: true, isMobile: true } });
  const p = phone.page;
  await openPage('look', phone);
  const head = await p.evaluate(() => {
    const h = document.getElementById('h-look'), r = h.getBoundingClientRect();
    return { title: document.getElementById('setTitle').textContent, h3: h.textContent, w: r.width, h: r.height, labelled: document.getElementById('sec-look').getAttribute('aria-labelledby') };
  });
  assert.equal(head.title, 'Appearance');
  assert.equal(head.h3, 'Appearance');
  assert.ok(head.w <= 1 && head.h <= 1, 'the page heading is there for screen readers only');
  assert.equal(head.labelled, 'h-look');
  assert.equal(await p.getByRole('heading', { name: 'Appearance', level: 3 }).count(), 1);
  // On a computer the page keeps its heading.
  await openPage('look');
  assert.ok(await page.evaluate(() => document.getElementById('h-look').getBoundingClientRect().height) > 20);
  // Touch without a keyboard: no hints of keys next to New chat or in the + menu.
  await closeDialogs(phone);
  assert.equal(await p.evaluate(() => getComputedStyle(document.getElementById('kbdNew')).display), 'none');
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.getElementById('kbdNew')).display), 'none');
});

test('a menu that scrolls fades into its own background', async () => {
  // A low window makes the model menu scroll.
  await page.setViewportSize({ width: 1280, height: 420 });
  try {
    await chatOpen(ui);
    await page.click('#modelBtn'); await page.waitForSelector('.menu');
    await page.waitForFunction(() => document.querySelector('.menu').classList.contains('can-scroll'));
    const fade = await page.evaluate(() => {
      const m = document.querySelector('.menu'), a = getComputedStyle(m, '::after');
      return { mask: getComputedStyle(m).maskImage, bg: a.backgroundImage, surface: getComputedStyle(m).backgroundColor, position: a.position };
    });
    assert.equal(fade.mask, 'none', 'what is under the menu does not show through');
    assert.equal(fade.position, 'sticky');
    assert.ok(fade.bg.includes(fade.surface), `the fade ends in the menu's own colour (${fade.bg})`);
    await page.keyboard.press('Escape');
  } finally { await page.setViewportSize(COMPUTER); }
});

// The fill of the line the keyboard is on is 1.2:1 against the menu, the same as the line under the pointer: too faint
// to see which line Enter runs (a Delete, say). That line has a ring of 3:1 against the fill and the menu, in both themes.
test('the line of a menu that the keyboard is on has a ring that can be seen, in both themes', async () => {
  const ring = () => page.evaluate(() => {
    const a = document.activeElement, s = getComputedStyle(a);
    return { visible: a.matches('.menu button:focus-visible'), style: s.outlineStyle, width: s.outlineWidth, colour: s.outlineColor, fill: s.backgroundColor,
      menu: getComputedStyle(a.closest('.menu')).backgroundColor };
  });
  try {
    for (const theme of ['Dark', 'Light']) {
      await openPage('look'); await choose('lookTheme', theme); await closeDialogs();
      await page.focus('#attach'); await page.keyboard.press('Enter'); await page.waitForSelector('.menu');
      await page.keyboard.press('ArrowDown');
      const r = await ring();
      assert.deepEqual([r.visible, r.style, r.width], [true, 'solid', '2px'], `${theme}: ${JSON.stringify(r)}`);
      for (const ground of [r.fill, r.menu]) assert.ok(contrast(r.colour, ground) >= 3, `${theme}: the ring ${r.colour} on ${ground} is ${contrast(r.colour, ground).toFixed(2)}:1`);
      await page.keyboard.press('Escape'); await page.waitForSelector('.menu', { state: 'detached' });
    }
  } finally { await openPage('look'); await choose('lookTheme', 'Dark'); await closeDialogs(); }
});

test('on a phone a toast leaves the head of Settings free: Back, the name of the page and Close are seen and can be tapped', async () => {
  if (!phone) phone = await open(app, { viewport: PHONE, context: { hasTouch: true, isMobile: true } });
  const p = phone.page, long = 'Gemini (Google AI Studio) added. Pick it with the model button below the message box.';
  // The toast is seen (the element at its centre is in it) and touches nothing of the head of Settings.
  const headFree = async where => {
    const t = await toastSeen(p);
    assert.ok(t.on && t.seen, `${where}: the toast is seen`);
    assert.equal(t.holder, 'settings');
    for (const sel of ['#setBack', '#setTitle', '#setClose']) {
      const b = await box(sel, p);
      assert.ok(!overlaps(t, b), `${where}: the toast (${Math.round(t.top)}-${Math.round(t.bottom)}) leaves ${sel} (${Math.round(b.top)}-${Math.round(b.bottom)}) free`);
    }
  };
  // A toast that shows when Settings opens goes along, under the head; one shown on a page and on the list of pages too.
  await chatOpen(phone, 'phone');
  await toast(long, p);
  assert.ok((await toastSeen(p)).top <= 24, 'over the chat it stands at the top');
  await openPage('models', phone);
  await headFree('a toast that was showing when Settings opened');
  await toast(long, p);
  await headFree('Settings › Models & keys');
  await p.locator('#setBack').tap();
  await p.waitForFunction(() => document.getElementById('settings').classList.contains('is-index'));
  await toast(long, p);
  await headFree('the list of pages');
  await closeDialogs(phone);

  // With 'Stay until closed' the message stays, and a tap on the Close of Settings closes Settings, not the message.
  await phone.sl(() => { const S = window.__sl.S; (S.look || (S.look = {})).popups = 'stay'; window.__sl.saveSettings(); });
  try {
    await openPage('models', phone);
    await toast(long, p);
    await headFree('Stay until closed');
    const c = await box('#setClose', p);
    await p.touchscreen.tap((c.left + c.right) / 2, (c.top + c.bottom) / 2);
    await p.waitForFunction(() => !document.getElementById('settings').open);
    const t = await toastSeen(p);
    assert.ok(t.on && t.seen && t.holder === 'body', 'the message stays until it is closed, back at the top');
    assert.ok(t.top <= 24);
    await p.getByRole('button', { name: 'Close message' }).tap();
    assert.equal((await toastSeen(p)).on, false);
  } finally { await phone.sl(() => { const S = window.__sl.S; if (S.look) delete S.look.popups; window.__sl.saveSettings(); }); }
});

// The requests to a pretend model, and holding one back until a test lets it go (b: the body of the request).
const MODEL = url => /\/(messages|chat\/completions|responses)$/.test(url.pathname);
async function holdBack(pick, p = page) {
  const waiting = []; let open = false;
  const handler = route => { let b = null; try { b = route.request().postDataJSON(); } catch {} if (open || !b || !pick(b)) return route.fallback(); waiting.push(route); };
  await p.route(MODEL, handler);
  const end = how => async () => { open = true; for (const r of waiting.splice(0)) await r[how]().catch(() => {}); await p.unroute(MODEL, handler); };
  return { count: () => waiting.length, release: end('fallback'), drop: end('abort') };
}

test('Scroll to the bottom on send: off also keeps the place with Work plan on, and the thread is busy while the plan is made', async () => {
  await page.click('#newChat');
  await ui.say('say: ' + 'A line of text that makes the chat long. '.repeat(260)); await ui.reply(/makes the chat long/);
  const where = () => page.evaluate(() => { const s = document.getElementById('scroll'); return { top: s.scrollTop, fromEnd: s.scrollHeight - s.clientHeight - s.scrollTop }; });
  const busy = () => page.evaluate(() => document.getElementById('thread').getAttribute('aria-busy'));
  // The plan has two steps; the request for it waits until the test lets it go.
  const planning = b => /You plan work for a chat assistant/.test(JSON.stringify(b));
  app.model.script(r => planning(r.body) ? { text: JSON.stringify({ title: 'Greetings', steps: [{ title: 'Say hello' }, { title: 'Say goodbye' }] }) } : null);
  const gate = await holdBack(planning);
  await ui.sl(() => { const S = window.__sl.S; (S.look || (S.look = {})).scrollOnSend = false; S.planMode = true; window.__sl.saveSettings(); });
  try {
    await page.evaluate(() => { document.getElementById('scroll').scrollTop = 0; });
    await ui.say('Greet me, in two steps.');
    await until('the request for the plan', async () => gate.count() === 1);
    assert.equal(await busy(), 'true', 'the thread is busy while the plan is made');
    assert.ok((await where()).top < 40, 'the place in the chat is kept while the plan is made');
    await gate.release();
    await until('the plan to be done', () => ui.sl(() => { const c = window.__sl.current(); return !!(c && c.plan && c.plan.state === 'done'); }));
    await ui.reply();
    assert.equal(await page.locator('.msg-user.is-step').count(), 2);
    assert.equal(await busy(), 'false');
    assert.ok((await where()).top < 40, 'the place in the chat is kept while the steps are done');
  } finally {
    await gate.drop(); app.model.script(null);
    await ui.sl(() => { const S = window.__sl.S; if (S.look) delete S.look.scrollOnSend; S.planMode = false; window.__sl.saveSettings(); });
  }
  // On (the default): the plan is made where it can be seen.
  await page.evaluate(() => { document.getElementById('scroll').scrollTop = 0; });
  await ui.sl(() => { window.__sl.S.planMode = true; window.__sl.saveSettings(); });
  try {
    await ui.say('say: down');
    await ui.reply(/down/);
    assert.ok((await where()).fromEnd < 80, 'sending scrolls to the bottom');
  } finally { await ui.sl(() => { window.__sl.S.planMode = false; window.__sl.saveSettings(); }); }
});

test('Reduce motion: the button to the latest message goes there at once', async () => {
  await page.click('#newChat');
  await ui.say('say: ' + 'A line of text that makes the chat long. '.repeat(260)); await ui.reply(/makes the chat long/);
  // Up in the chat, the button shows; how far from the end the chat is right after the click.
  const jump = async () => {
    await page.evaluate(() => { const s = document.getElementById('scroll'); s.scrollTop = 0; s.dispatchEvent(new Event('scroll')); });
    await page.waitForSelector('#jumpDown:not([hidden])');
    return page.evaluate(() => { const s = document.getElementById('scroll'); document.getElementById('jumpDown').click(); return Math.round(s.scrollHeight - s.clientHeight - s.scrollTop); });
  };
  try {
    await openPage('look'); await choose('lookMotion', 'Reduce'); await closeDialogs();
    assert.equal(await jump(), 0, 'Motion Reduce: at the end at once');
    await openPage('look'); await choose('lookMotion', 'System'); await closeDialogs();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await jump(), 0, 'Motion System on a device that asks for less motion: at the end at once');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    assert.ok(await jump() > 200, 'otherwise it glides down as before');
  } finally {
    await page.emulateMedia({ reducedMotion: null });
    await ui.sl(() => { const S = window.__sl.S; if (S.look) delete S.look.motion; window.__sl.saveSettings(); });
    await page.evaluate(async () => (await import('/app/ui/theme.js')).applyTheme());
  }
});

test('a warning in a menu is amber, apart from the accent, in both themes', async () => {
  await chatOpen(ui);
  for (const theme of ['Dark', 'Light']) {
    await openPage('look'); await choose('lookTheme', theme); await closeDialogs();
    await page.click('#modelBtn'); await page.locator('.menu button', { hasText: /^Effort/ }).click();
    const badge = page.locator('.menu .badge.warn');
    assert.equal(await badge.textContent(), 'Uses the most tokens');
    const drawnAs = await badge.evaluate(b => ({ color: getComputedStyle(b).color, ground: getComputedStyle(b).backgroundColor }));
    assert.equal(drawnAs.color, await drawn('var(--warn)'), theme);
    assert.notEqual(drawnAs.color, await drawn('var(--accent)'), theme);
    const i = await page.evaluate(() => { const x = document.createElement('i'); x.style.backgroundColor = 'var(--warn-soft)'; document.body.appendChild(x); const c = getComputedStyle(x).backgroundColor; x.remove(); return c; });
    assert.equal(drawnAs.ground, i, theme);
    await page.keyboard.press('Escape'); await page.waitForSelector('.menu', { state: 'detached' });
  }
  await openPage('look'); await choose('lookTheme', 'Dark'); await closeDialogs();
});

/* ---- the foot of the sidebar, the greeting, the closed sidebar on a phone ---- */

// The sidebar slides: it is open when all of it is in view, closed when all of it is out of view.
const side = (state, p = page) => p.waitForFunction(s => {
  const r = document.getElementById('side').getBoundingClientRect();
  return s === 'open' ? r.left >= -0.5 : r.right <= 0.5;
}, state);
// The name of this person as the page shows it, set on this device only.
const named = (name, u = ui) => u.sl(async n => { window.__sl.S.name = n; (await import('/app/ui/theme.js')).paintUser(); }, name);

test('the button at the foot of the sidebar is called Settings, with the name after it, and what is set up is its description', async () => {
  const was = await ui.sl(() => window.__sl.S.name);
  try {
    await named('Ada Lovelace');
    const h = await heard('#openSettings'), state = await page.textContent('#userState');
    assert.deepEqual([h.role, h.name], ['button', 'Settings, Ada Lovelace']);
    assert.ok(state, 'the line under the name says something');
    assert.equal(h.description, state);
    // Without a name of one's own it shows the account and is called after it; without either, Settings alone.
    await named('');
    const acct = await ui.sl(() => localStorage.getItem('sleutel.account') || '');
    assert.equal((await heard('#openSettings')).name, acct ? `Settings, ${acct}` : 'Settings');
  } finally { await named(was); }
});

test('a long name at the foot of the sidebar ends in … inside the sidebar, also on a narrow phone', async () => {
  const name = 'Maximiliana Wolfeschlegelsteinhausenberger X';
  assert.equal(name.length, 44);
  const narrow = await open(app, { viewport: { width: 360, height: 780 } }), p = narrow.page;
  try {
    await named(name, narrow);
    await p.click('#openSide'); await side('open', p);
    const foot = await p.evaluate(() => {
      const n = document.getElementById('userName'), s = document.getElementById('side').getBoundingClientRect();
      const r = n.getBoundingClientRect(), gear = document.querySelector('#openSettings > :last-child').getBoundingClientRect();
      return { display: getComputedStyle(n).display, cut: n.scrollWidth > n.clientWidth, ellipsis: getComputedStyle(n).textOverflow,
        inside: r.left >= s.left && r.right <= s.right, gear: gear.width > 0 && gear.right <= s.right, line: Math.round(r.height) <= 20 };
    });
    assert.deepEqual(foot, { display: 'block', cut: true, ellipsis: 'ellipsis', inside: true, gear: true, line: true });
    // the full name is still what the button is called
    assert.equal((await heard('#openSettings', p)).name, `Settings, ${name}`);
  } finally { await narrow.close(); }
});

// A name with a word too long for a phone (a long surname, an e-mail address) breaks in the greeting of a new chat, which
// stays on the screen; the page does not get wider than the screen.
test('a long word in the name stays inside the greeting of a new chat on a phone', async () => {
  const p390 = await open(app, { viewport: PHONE }), p = p390.page;
  try {
    for (const name of ['Anna Wolfeschlegelsteinhausenbergerdorff', 'maximilian.vanderstraeten@example.com']) {
      await named(name, p390);
      assert.match(await p.locator('#greetText').innerText(), new RegExp(name.split(/[ .@]/).pop() + '$'));
      const g = await p.evaluate(() => {
        const t = document.getElementById('greetText').getBoundingClientRect(), d = document.documentElement;
        return { left: t.left >= 0, right: t.right <= innerWidth, wide: d.scrollWidth > d.clientWidth };
      });
      assert.deepEqual(g, { left: true, right: true, wide: false }, name);
    }
  } finally { await p390.close(); }
});

test('on a phone the closed sidebar casts no shadow at the edge of the screen, in the light theme', async () => {
  const p390 = await open(app, { viewport: PHONE }), p = p390.page;
  const shadow = () => p.evaluate(() => getComputedStyle(document.getElementById('side')).boxShadow);
  try {
    await p390.sl(async () => { window.__sl.S.theme = 'light'; (await import('/app/ui/theme.js')).applyTheme(); });
    await side('closed', p);
    assert.equal(await shadow(), 'none');
    // open, it lies over the chat with its shadow; closed again, the shadow goes once it has slid out
    await p.click('#openSide'); await side('open', p);
    assert.notEqual(await shadow(), 'none');
    await p.mouse.click(PHONE.width - 10, PHONE.height / 2); await side('closed', p);
    await until('the shadow gone', async () => await shadow() === 'none', 3000);
  } finally { await p390.close(); }
});

// What is drawn in the accent colour on the sidebar is read against the sidebar's own background, also in the light
// theme: every text there reaches 4.5:1 on what is behind it, the line under the name in its warning colour too.
// Read in one go, as the list can be drawn anew between two reads.
const sideTexts = (within = '#side') => page.evaluate(w => {
  const ground = e => { for (let x = e; x; x = x.parentElement) { const b = getComputedStyle(x).backgroundColor; if (!/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(b)) return b; } return 'rgb(255, 255, 255)'; };
  const out = [];
  for (const box of document.querySelectorAll(w)) {
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) {
      const e = n.parentElement, text = n.textContent.trim();
      if (!text || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      out.push([`${e.tagName.toLowerCase()}.${[...e.classList].join('.')}: ${text.slice(0, 30)}`, getComputedStyle(e).color, ground(e), !!e.closest('.chat-item.is-active')]);
    }
  }
  return out;
}, within);
const under = (texts, min) => texts.map(([what, fg, bg]) => [what, Math.round(contrast(fg, bg) * 100) / 100]).filter(([, c]) => c < min);
async function lightSidebar(run) {
  await chatOpen(ui);
  await openPage('look'); await choose('lookTheme', 'Light'); await closeDialogs();
  try {
    await ui.sl(() => { const c = window.__sl.current(); c.labels = ['work']; window.__sl.saveChats(); window.__sl.renderAll(); });
    await run();
  } finally {
    await ui.sl(async () => { const c = window.__sl.current(); delete c.labels; window.__sl.saveChats(); window.__sl.renderAll(); (await import('/app/ui/theme.js')).paintUser(); });
    await openPage('look'); await choose('lookTheme', 'Dark'); await closeDialogs();
  }
}
test('in the light theme every text of the sidebar reaches 4.5:1 on its background, the line under the name when a key is missing too', async () => {
  await lightSidebar(async () => {
    // the line under the name as it is when no AI service is set up, in its warning colour
    await page.evaluate(() => { const st = document.getElementById('userState'); st.textContent = 'Add API key'; st.classList.add('is-missing'); });
    const texts = await sideTexts();
    assert.ok(texts.some(([what]) => what === 'span.user-state.is-missing: Add API key'), JSON.stringify(texts));
    assert.equal(texts.filter(([, fg]) => fg === 'rgb(138, 99, 22)').length, 0, 'no text in the accent colour, which is 4.41:1 there');
    assert.deepEqual(under(texts.filter(t => !t[3]), 4.5), []);
  });
});

test('in the light theme the labels of the selected chat reach 4.5:1 on its fill', async () => {
  await lightSidebar(async () => {
    assert.deepEqual(under(await sideTexts('#side .chat-item.is-active'), 4.5), []);
    // With more contrast the labels keep that mode's own, deeper grey.
    const tags = () => ui.sl(() => getComputedStyle(document.querySelector('#side .chat-item.is-active .chat-tags')).color);
    await ui.sl(() => { document.documentElement.dataset.contrastWas = document.documentElement.dataset.contrast || ''; document.documentElement.dataset.contrast = 'more'; });
    try { assert.equal(await tags(), 'rgb(75, 71, 64)'); }
    finally { await ui.sl(() => { const d = document.documentElement.dataset; if (d.contrastWas) d.contrast = d.contrastWas; else delete d.contrast; delete d.contrastWas; }); }
  });
});

// The status line for screen readers (#replyNews) is out of sight in the top corner: it never makes the page scroll.
test('the page is as high as the screen, on a computer and on a phone', async () => {
  for (const size of [COMPUTER, PHONE]) {
    await page.setViewportSize(size);
    try {
      const m = await page.evaluate(() => { const d = document.scrollingElement, r = document.getElementById('replyNews').getBoundingClientRect(); return { high: d.scrollHeight <= innerHeight, news: r.top >= 0 && r.bottom <= innerHeight }; });
      assert.deepEqual(m, { high: true, news: true }, JSON.stringify(size));
    } finally { await page.setViewportSize(COMPUTER); }
  }
});

// The placeholder of a field ('sk-…' in the key fields of Models & keys) can be read: 4.5:1 on the field in the dark
// theme, with More contrast too; in the light theme at least as before (4.61:1, the browser's own grey on white).
test('the placeholders of the fields of Settings reach 4.5:1 in the dark theme and with More contrast, and the light theme keeps its contrast', async () => {
  const setLook = (theme, more) => ui.sl(async ([t, m]) => { const S = window.__sl.S; S.theme = t; S.look = { ...(S.look || {}), contrast: m ? 'more' : 'normal' };
    window.__sl.saveSettings(); (await import('/app/ui/theme.js')).applyTheme(); }, [theme, more]);
  const ratio = () => page.evaluate(() => {
    const f = document.getElementById('key-openai');
    let bg = getComputedStyle(f).backgroundColor;
    for (let x = f.parentElement; /rgba\(\d+, \d+, \d+, 0\)|transparent/.test(bg) && x; x = x.parentElement) bg = getComputedStyle(x).backgroundColor;
    return [f.placeholder, getComputedStyle(f, '::placeholder').color, bg];
  });
  const got = {};
  try {
    await openPage('models'); await page.waitForSelector('#key-openai');
    for (const [name, theme, more] of [['dark', 'dark', false], ['dark, more contrast', 'dark', true], ['light', 'light', false]]) {
      await setLook(theme, more);
      const [placeholder, fg, bg] = await ratio();
      assert.equal(placeholder, 'sk-…');
      got[name] = Math.round(contrast(fg, bg) * 100) / 100;
    }
  } finally { await setLook('dark', false); }
  assert.ok(got.dark >= 4.5 && got['dark, more contrast'] >= 4.5 && got.light >= 4.61, JSON.stringify(got));
});

// The placeholders of the search fields say what the field is for, and can be read as well as those of the other
// fields: 4.5:1 on the colour behind them, in the dark and the light theme, with More contrast too. They are the Find
// bar of a chat, the palette (Ctrl+K), the search of a long list of Settings (Prompts with nine prompts) and the search
// of Passwords & keys. Before, the browser's own grey stood there, 3.4:1 on a dark field.
test('every placeholder reaches 4.5:1 in dark, light and More contrast', async () => {
  const setLook = (theme, more) => ui.sl(async ([t, m]) => { const S = window.__sl.S; S.theme = t; S.look = { ...(S.look || {}), contrast: m ? 'more' : 'normal' };
    window.__sl.saveSettings(); (await import('/app/ui/theme.js')).applyTheme(); }, [theme, more]);
  // The placeholder of the field and the colour behind it, with the fills of translucent layers laid on the page's own.
  const seen = sel => page.evaluate(s => {
    const f = document.querySelector(s), parse = c => { const p = /rgba?\(([^)]+)\)/.exec(c)[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
    const layers = []; for (let x = f; x; x = x.parentElement) { const c = parse(getComputedStyle(x).backgroundColor); if (c[3] > 0) { layers.push(c); if (c[3] >= 1) break; } }
    let bg = layers.length && layers[layers.length - 1][3] >= 1 ? layers.pop() : parse(getComputedStyle(document.documentElement).backgroundColor);
    for (let i = layers.length - 1; i >= 0; i--) { const [r, g, b, a] = layers[i]; bg = [r * a + bg[0] * (1 - a), g * a + bg[1] * (1 - a), b * a + bg[2] * (1 - a), 1]; }
    const ph = parse(getComputedStyle(f, '::placeholder').color), a = ph[3];
    const fg = [0, 1, 2].map(i => Math.round(ph[i] * a + bg[i] * (1 - a)));
    return [f.placeholder, `rgb(${fg.join(', ')})`, `rgb(${bg.slice(0, 3).map(Math.round).join(', ')})`];
  }, sel);
  const low = [];
  const check = async (where, sel, look) => { const [placeholder, fg, bg] = await seen(sel); const c = Math.round(contrast(fg, bg) * 100) / 100; if (c < 4.5) low.push(`${look}: ${where} “${placeholder}” ${c}:1`); };
  const id = await ui.sl(() => { const sl = window.__sl, id = 'ph' + Date.now().toString(36), at = Date.now();
    sl.chats.push({ id, title: 'Placeholders', titled: true, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Hello there.' }], provider: 'anthropic', model: 'claude-haiku-5-5' }] });
    for (let i = 0; i < 9; i++) sl.S.prompts.push({ id: 'ph' + i, name: 'sample' + i, text: 'A prompt of the test number ' + i });
    sl.saveChats(); sl.saveSettings(); sl.openChat(id); return id; });
  try {
    for (const [look, theme, more] of [['dark', 'dark', false], ['light', 'light', false], ['dark, More contrast', 'dark', true], ['light, More contrast', 'light', true]]) {
      await setLook(theme, more);
      await page.focus('#input'); await page.keyboard.press('Control+f'); await page.waitForSelector('.find-field', { state: 'visible' });
      await check('Find', '.find-field', look); await page.keyboard.press('Escape');
      await page.focus('#input'); await page.keyboard.press('Control+k'); await page.waitForSelector('#paletteField', { state: 'visible' });
      await check('the palette', '#paletteField', look); await page.keyboard.press('Escape');
      await openPage('prompts'); await page.waitForSelector('#settings .list-search input', { state: 'visible' });
      await check('Settings › Prompts', '#settings .list-search input', look);
      await openPage('vault'); await page.waitForSelector('#vaultSearch', { state: 'visible' });
      await check('Passwords & keys', '#vaultSearch', look);
      await page.evaluate(() => document.getElementById('settings').close());
    }
  } finally {
    await setLook('dark', false);
    await ui.sl(i => { const sl = window.__sl; sl.S.prompts = sl.S.prompts.filter(p => !/^ph\d$/.test(p.id)); sl.saveSettings(); const at = sl.chats.findIndex(c => c.id === i); if (at >= 0) sl.chats.splice(at, 1); sl.saveChats(); sl.newChat(); }, id);
  }
  assert.deepEqual(low, []);
});

// On a touch screen the choices of Settings › Appearance (theme, accent colour, font, text size, width, density,
// motion, contrast) are as easy to tap as the other controls: 40 by 40 at least. On a 360 px phone each group of them
// still fits its row. With a mouse they keep their sizes: 28 px high, the colours 32 px wide.
test('on a touch phone every segment button of Appearance is at least 40x40', async () => {
  const sizes = p => p.evaluate(() => [...document.querySelectorAll('#settings .seg')].filter(s => s.getClientRects().length).map(s => ({
    icons: s.classList.contains('is-icons'), over: s.scrollWidth > s.clientWidth + 1 || s.getBoundingClientRect().right > s.closest('.set-row').getBoundingClientRect().right + 0.5,
    buttons: [...s.querySelectorAll('.seg-btn')].map(b => { const r = b.getBoundingClientRect(); return [b.textContent.trim() || b.getAttribute('aria-label') || b.title, Math.round(r.width), Math.round(r.height)]; }) })));
  for (const width of [390, 360]) {
    const touch = await open(app, { viewport: { width, height: 844 }, context: { hasTouch: true, isMobile: true } }), p = touch.page;
    try {
      await openPage('look', touch); await p.waitForSelector('#settings .seg-btn', { state: 'visible' });
      const groups = await sizes(p);
      assert.ok(groups.length >= 8, `${groups.length} groups of choices`);
      const small = groups.flatMap(g => g.buttons).filter(([, w, h]) => w < 40 || h < 40);
      assert.deepEqual(small, [], `at ${width} px these choices are smaller than 40x40`);
      assert.deepEqual(groups.filter(g => g.over).map(g => g.buttons.map(b => b[0]).join(' ')), [], `at ${width} px these groups are wider than their row`);
      assert.deepEqual(touch.errors.filter(e => !/Failed to load resource/.test(e)), []);
    } finally { await touch.close(); }
  }
  await openPage('look'); await page.waitForSelector('#settings .seg-btn', { state: 'visible' });
  const desk = (await sizes(page)).flatMap(g => g.buttons.map(([name, w, h]) => ({ name, icon: g.icons, w, h })));
  assert.deepEqual(desk.filter(b => b.h !== 28 || (b.icon && b.w !== 32)), [], 'with a mouse the choices keep their sizes');
  await page.evaluate(() => document.getElementById('settings').close());
});

// Forced colours (Windows High Contrast; IMPROVE3 note 17, gui-3 of the review of a8a7e0b): the system draws every fill
// in its own colours, so the fill that marks the chosen line of the / list and the open chat in the sidebar was lost,
// and a listening microphone looked like one that does not listen. The chosen line and the open chat get an outline of
// the system's Highlight colour, and the listening microphone a Highlight fill. In a page of its own, with a speech
// recognition that stands in for the browser's.
test('in forced colours the chosen line of the / list, the open chat and a listening microphone can be told apart', async () => {
  const fc = await open(app, { viewport: COMPUTER }), p = fc.page;
  await fc.ctx.addInitScript(() => { window.SpeechRecognition = class { start() {} stop() { setTimeout(() => this.onend && this.onend(), 0); } abort() { this.stop(); } }; });
  try {
    await fc.reload();
    await fc.say('say: The first chat.'); await fc.reply(/first chat/);
    await p.click('#newChat'); await fc.say('say: The second chat.'); await fc.reply(/second chat/);
    await p.emulateMedia({ forcedColors: 'active' });
    const style = sel => p.evaluate(s => { const e = document.querySelector(s); if (!e) return null; const c = getComputedStyle(e); return { outline: c.outlineStyle, bg: c.backgroundColor, color: c.color }; }, sel);
    // The alpha of a colour as getComputedStyle gives it: forced colours keep the alpha of a fill of the page, so the
    // listening microphone's fill of 12% was Canvas at 12%, which cannot be seen (the Highlight of the browser that
    // stands in for the system's has an alpha of its own, 0.8).
    const alpha = c => { const m = /rgba?\(([^)]*)\)/.exec(c); const v = m ? m[1].split(/[ ,/]+/).filter(Boolean) : []; return v.length > 3 ? +v[3] : 1; };
    const got = {};
    await p.fill('#input', '/'); await p.waitForSelector('#slash:not([hidden]) [role=option]'); await p.keyboard.press('ArrowDown');
    got.slash = (await style('#slash [aria-selected=true]')).outline;
    got.slashOther = (await style('#slash [role=option]:not([aria-selected=true])')).outline;
    await p.fill('#input', ''); await p.keyboard.press('Escape');
    got.chat = (await style('#chatList .chat-item.is-active')).outline;
    got.chatOther = (await style('#chatList .chat-item:not(.is-active)')).outline;
    const still = await style('#mic[aria-pressed=false]');
    await p.click('#mic'); await p.waitForSelector('#mic[aria-pressed=true]');
    await p.waitForFunction(() => document.getElementById('mic').getAnimations().length === 0);    // the fill is drawn over 0.15 s
    const on = await style('#mic[aria-pressed=true]');
    got.mic = { filled: alpha(on.bg) >= 0.5 && on.bg !== still.bg, readable: on.color !== on.bg };
    await p.click('#mic'); await p.waitForSelector('#mic[aria-pressed=false]');
    // The chosen line of the / list and the open chat have an outline, the others none; the listening microphone has a
    // fill of its own that can be seen, with its icon in another colour.
    assert.deepEqual(got, { slash: 'solid', slashOther: 'none', chat: 'solid', chatOther: 'none', mic: { filled: true, readable: true } }, JSON.stringify({ still, on }));
    assert.deepEqual(fc.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await fc.close(); }
});

// On a touch screen the button to the latest message and the heads of the steps of a reply that ran a command are 40 px
// high at least, as the other controls there (IMPROVE3 note 17, gui-5: 38 and 39 px); with a mouse they keep their
// sizes. The command is answered by the test, in the page: the sandbox is never asked.
test('on a touch phone the button to the latest message and the heads of the steps are 40 px, with a mouse as before', async () => {
  const measure = async u => {
    const pg = u.page;
    await pg.route('**/api/sandbox/run', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ exit: 0, stdout: 'total 12\nnotes.txt\n', stderr: '', box: 'b1', files: [] }) }));
    await u.sl(() => { const S = window.__sl.S; S.sandbox.on = true; S.sandbox.allow = ['ls']; window.__sl.saveSettings(); window.__sl.renderModes(); });
    for (let i = 0; i < 4; i++) { await u.say('say: line ' + i + ' ' + 'word '.repeat(40)); await u.reply(); }
    await u.say('run: ls -la'); await u.reply(/Result/);
    await pg.click('#thread .msg-assistant:last-child summary.steps-head');
    const heads = await pg.evaluate(() => [...document.querySelectorAll('#thread .msg-assistant:last-child :is(summary.steps-head, summary.step-row)')].filter(s => s.getClientRects().length)
      .map(s => [s.className.split(' ')[0], Math.round(s.getBoundingClientRect().height)]));
    await pg.evaluate(() => { const s = document.getElementById('scroll'); s.scrollTop = 0; s.dispatchEvent(new Event('scroll')); });
    await pg.waitForSelector('#jumpDown:not([hidden])');
    const jump = await pg.evaluate(() => { const r = document.getElementById('jumpDown').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; });
    return { heads, jump };
  };
  const touch = await open(app, { viewport: PHONE, context: { hasTouch: true, isMobile: true } });
  try {
    const m = await measure(touch);
    assert.ok(m.heads.length >= 2, `${m.heads.length} heads`);
    assert.deepEqual({ under40: m.heads.filter(([, h]) => h < 40), jump: m.jump.every(x => x >= 40) }, { under40: [], jump: true },
      `the heads of the steps and the button to the latest message (${m.jump.join('x')}) are 40 px at least`);
    assert.deepEqual(touch.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await touch.close(); }
  const mouse = await open(app, { viewport: COMPUTER });
  try {
    assert.deepEqual(await measure(mouse), { heads: [['steps-head', 40], ['step-row', 39]], jump: [38, 38] }, 'with a mouse as before');
  } finally { await mouse.close(); }
});

// The hands-free button next to the microphone has the same fill of the danger colour while it is on: in forced colours
// that fill was lost too, and on looked like off (only aria-pressed and the voice bar told). It gets the Highlight fill of
// the listening microphone. In a page of its own, with a speech recognition and a speech synthesis that stand in for the
// browser's, so that hands-free is offered.
test('in forced colours hands-free that is on can be told from off', async () => {
  const fc = await open(app, { viewport: COMPUTER }), p = fc.page;
  await fc.ctx.addInitScript(() => {
    window.SpeechRecognition = class { start() {} stop() { setTimeout(() => this.onend && this.onend(), 0); } abort() { this.stop(); } };
    const synth = { speaking: false, pending: false, paused: false, speak() {}, cancel() {}, pause() {}, resume() {}, getVoices: () => [], addEventListener() {}, removeEventListener() {} };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  });
  try {
    await fc.reload();
    await p.waitForSelector('#handsFree:not([hidden])');
    await p.emulateMedia({ forcedColors: 'active' });
    const style = () => p.evaluate(() => { const c = getComputedStyle(document.getElementById('handsFree')); return { bg: c.backgroundColor, color: c.color }; });
    const alpha = c => { const m = /rgba?\(([^)]*)\)/.exec(c); const v = m ? m[1].split(/[ ,/]+/).filter(Boolean) : []; return v.length > 3 ? +v[3] : 1; };
    const off = await style();
    await p.click('#handsFree'); await p.waitForSelector('#handsFree[aria-pressed=true]');
    await p.waitForFunction(() => document.getElementById('handsFree').getAnimations().length === 0);
    const on = await style();
    await p.click('#handsFree'); await p.waitForSelector('#handsFree[aria-pressed=false]');
    assert.deepEqual({ filled: alpha(on.bg) >= 0.5 && on.bg !== off.bg, readable: on.color !== on.bg }, { filled: true, readable: true }, JSON.stringify({ off, on }));
    assert.deepEqual(fc.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await fc.close(); }
});
