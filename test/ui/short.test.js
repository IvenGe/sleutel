'use strict';
// Short windows (IMPROVE3 note 17, gui-1 of the review of a8a7e0b): a phone held sideways (844x390, and 844x200 with its
// keyboard up) and a window at 400% zoom (320x256) keep room to read and to type. A short touch window counts as a phone
// (core/dom.js isSmall, script#startSide): the sidebar starts closed and opens over the chat, Settings opens as on a
// phone, and the toast stands at the top. In a window no higher than 500 px the fine print goes, the message box is a
// little lower, a dialog scrolls as a whole, and the button to the latest message stays under the top bar or goes. A
// computer at 1280x800 and a phone at 390x844 look as before.
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/short.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app;
before(async () => { app = await stack(); });
after(async () => { if (app) await app.stop(); await done(); });

const TOUCH = { isMobile: true, hasTouch: true };
// A chat with n questions and their replies, long enough to scroll.
async function chatWith(ui, n = 3) { for (let i = 0; i < n; i++) { await ui.say('say: line ' + i + ' ' + 'word '.repeat(40)); await ui.reply(); } }
const rect = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); if (!e || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; }, sel);
const round = r => r && [r.left, r.top, r.width, r.height].map(Math.round);
const inWindow = (page, sel) => page.evaluate(s => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; }, sel);
// The conversation scrolled to its top, with the scroll event the page listens to.
const toTop = page => page.evaluate(() => { const s = document.getElementById('scroll'); s.scrollTop = 0; s.dispatchEvent(new Event('scroll')); });
const noErrors = ui => assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);

test('a phone held sideways starts with the sidebar closed, opens it over the chat, and keeps 40% of the screen to read', async () => {
  const ui = await open(app, { viewport: { width: 844, height: 390 }, context: TOUCH }), page = ui.page;
  try {
    assert.equal(await page.evaluate(() => document.getElementById('app').classList.contains('side-closed')), true, 'the sidebar starts closed');
    await chatWith(ui);
    const h = await page.evaluate(() => [document.getElementById('scroll').clientHeight, innerHeight]);
    assert.ok(h[0] >= 0.4 * h[1], `the conversation has ${h[0]} of ${h[1]} px`);
    // The sidebar opens over the chat, with the backdrop, as on a phone; the chat keeps the whole width under it.
    await page.click('#openSide');
    await page.waitForFunction(() => !document.getElementById('app').classList.contains('side-closed'));
    const over = await page.evaluate(() => ({ side: getComputedStyle(document.getElementById('side')).position, backdrop: getComputedStyle(document.getElementById('backdrop')).display,
      main: Math.round(document.getElementById('main').getBoundingClientRect().width), W: innerWidth }));
    assert.deepEqual(over, { side: 'fixed', backdrop: 'block', main: 844, W: 844 });
    // A chat picked in it closes it, as on a phone.
    await page.locator('#chatList .chat-link').first().click();
    await page.waitForFunction(() => document.getElementById('app').classList.contains('side-closed'));
    // Settings opens as on a phone: a page with its name and Back in the head, and Back to the list of pages.
    await ui.sl(() => window.__sl.openSettingsTab('general'));
    await page.waitForSelector('#settings[open]');
    assert.deepEqual(await page.evaluate(() => [document.getElementById('setTitle').textContent, !!document.getElementById('setBack').getClientRects().length,
      !!document.getElementById('setTabs').getClientRects().length, !!document.getElementById('setBody').getClientRects().length]), ['General', true, false, true]);
    await page.click('#setBack');
    assert.deepEqual(await page.evaluate(() => [document.getElementById('setTitle').textContent, !!document.getElementById('setTabs').getClientRects().length,
      !!document.getElementById('setBody').getClientRects().length]), ['Settings', true, false]);
    await page.click('#setClose');
    await page.waitForFunction(() => !document.getElementById('settings').open);
    // A toast stands at the top, clear of the message box.
    await page.evaluate(async () => (await import('/app/ui/toast.js')).toast('Saved'));
    await page.waitForFunction(() => document.getElementById('toast').getAnimations().length === 0);
    const t = await rect(page, '#toast'), c = await rect(page, '#composer');
    assert.ok(t.bottom <= c.top && t.top >= 0, `the toast ${JSON.stringify(round(t))} lies over the message box ${JSON.stringify(round(c))}`);
    noErrors(ui);
  } finally { await ui.close(); }
});

test('at 400% zoom (320x256) the conversation keeps 90 px, and the button to the latest message stays under the top bar', async () => {
  const ui = await open(app, { viewport: { width: 320, height: 256 } }), page = ui.page;
  try {
    await chatWith(ui);
    assert.ok(await page.evaluate(() => document.getElementById('scroll').clientHeight) >= 90, 'the conversation has 90 px at least');
    assert.equal(await rect(page, '.fineprint'), null, 'the fine print gives its room to the conversation');
    await toTop(page); await sleep(300);
    const jump = await rect(page, '#jumpDown'), bar = await rect(page, '#main > .topbar');
    assert.ok(!jump || jump.top >= bar.bottom + 8, `the button ${JSON.stringify(round(jump))} stands over the top bar ${JSON.stringify(round(bar))}`);
    assert.ok(await inWindow(page, '#input') && await inWindow(page, '#send'), 'the message box and Send stay in sight');
    noErrors(ui);
  } finally { await ui.close(); }
});

test('a phone held sideways with its keyboard up (844x200): New environment and Settings scroll as a whole', async () => {
  const ui = await open(app, { viewport: { width: 844, height: 200 }, context: TOUCH }), page = ui.page;
  try {
    await chatWith(ui, 2);
    // Too little room for the conversation to show the button: it waits until there is room again.
    await toTop(page); await sleep(300);
    assert.equal(await rect(page, '#jumpDown'), null, 'no button over a conversation under 90 px high');
    await ui.sl(() => window.__sl.editEnv(null));
    await page.waitForSelector('#editor[open]');
    const body = await rect(page, '#edBody');
    assert.ok(body.height >= 80, `the body of the editor is ${Math.round(body.height)} px high`);
    assert.ok(await inWindow(page, '#ed-name') && await inWindow(page, 'label[for="ed-name"]'), 'the name and its label are in the window');
    // The dialog scrolls as a whole: its foot comes into sight at the end.
    const scroller = await page.evaluate(() => { const d = document.querySelector('#editor .dlg'); return d.scrollHeight > d.clientHeight && getComputedStyle(d).overflowY; });
    assert.equal(scroller, 'auto', 'the dialog scrolls');
    await page.evaluate(() => { const d = document.querySelector('#editor .dlg'); d.scrollTop = d.scrollHeight; });
    assert.ok(await inWindow(page, '#edSave') && await inWindow(page, '#edCancel'), 'Save and Cancel come into sight');
    await page.click('#edCancel');
    await page.waitForFunction(() => !document.getElementById('editor').open);
    // Settings: the page scrolls with its head and foot, not in a strip of its own between them.
    await ui.sl(() => window.__sl.openSettingsTab('general'));
    await page.waitForSelector('#settings[open]');
    const s = await page.evaluate(() => { const d = document.querySelector('#settings .dlg'), b = document.getElementById('setBody');
      return { dlg: d.scrollHeight > d.clientHeight, own: b.scrollHeight > b.clientHeight + 1, body: Math.round(b.getBoundingClientRect().height) }; });
    assert.deepEqual([s.dlg, s.own], [true, false], `Settings scrolls as a whole: ${JSON.stringify(s)}`);
    assert.ok(await inWindow(page, '#setClose'), 'Close is in sight');
    await page.click('#setClose');
    noErrors(ui);
  } finally { await ui.close(); }
});

// The measures of fcc6e81 (before this change): a computer and a phone look as they did.
test('on a computer at 1280x800 and a phone at 390x844 the top bar, the message box, the conversation and a dialog keep their sizes', async () => {
  const BEFORE = {
    computer: { topbar: [288, 0, 992, 52], composer: [416, 659, 736, 98], scroll: 607, fine: true, editor: [24, 776], settings: [20, 780] },
    phone: { topbar: [0, 0, 390, 52], composer: [12, 703, 366, 104], scroll: 651, fine: true, editor: [8, 836], settings: [1, 845] },
  };
  for (const [name, vp, ctx] of [['computer', { width: 1280, height: 800 }, {}], ['phone', { width: 390, height: 844 }, TOUCH]]) {
    const ui = await open(app, { viewport: vp, context: ctx }), page = ui.page;
    try {
      await chatWith(ui);
      const got = { topbar: round(await rect(page, '#main > .topbar')), composer: round(await rect(page, '#composer')), scroll: await page.evaluate(() => document.getElementById('scroll').clientHeight),
        fine: !!(await rect(page, '.fineprint')) };
      await ui.sl(() => window.__sl.editEnv(null)); await page.waitForSelector('#editor[open]');
      got.editor = await page.evaluate(() => { const r = document.getElementById('editor').getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; });
      await page.click('#edCancel'); await page.waitForFunction(() => !document.getElementById('editor').open);
      await ui.sl(() => window.__sl.openSettingsTab('general')); await page.waitForSelector('#settings[open]');
      got.settings = await page.evaluate(() => { const r = document.querySelector('#settings .dlg').getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; });
      await page.click('#setClose');
      assert.deepEqual(got, BEFORE[name], name);
      noErrors(ui);
    } finally { await ui.close(); }
  }
});

// A computer whose window is short (no higher than 500 px: the developer tools docked at the bottom of a 1366x768
// screen, 1920x1080 at 225%) keeps the Settings of a computer: the list of pages and the page scroll on their own, under
// a head that stays. A page picked low in the list opens at its top, with its name and its first words in sight, and the
// line under its head comes once the page itself is scrolled (ui/settings-pages.js scrolls and watches #setBody). A short
// touch window is a phone held sideways, laid out as a phone (the tests above).
test('on a computer at 1280x450 the pages of Settings scroll on their own: a page picked low in the list shows from its top', async () => {
  const ui = await open(app, { viewport: { width: 1280, height: 450 } }), page = ui.page;
  try {
    await ui.sl(() => window.__sl.openSettingsTab('general'));
    await page.waitForSelector('#settings[open]');
    const own = await page.evaluate(() => { const d = document.querySelector('#settings .dlg'), b = document.getElementById('setBody');
      return { dialog: d.scrollHeight > d.clientHeight + 1, page: b.scrollHeight > b.clientHeight + 1 }; });
    assert.deepEqual(own, { dialog: false, page: true }, 'the page scrolls, not the dialog');
    // The wheel over the page scrolls the page, and its head gets its line.
    await page.mouse.move(900, 300); await page.mouse.wheel(0, 300);
    await page.waitForFunction(() => document.getElementById('sec-general').classList.contains('is-scrolled'));
    // Scrolled to the end of the list of pages, the last one is picked with the mouse: it shows from its top.
    await page.evaluate(() => { document.getElementById('setTabs').scrollTop = 1e6; document.querySelector('#settings .dlg').scrollTop = 1e6; });
    const last = page.locator('#setTabs .set-tab:visible').last(), name = (await last.locator('.set-tab-name').textContent()).trim();
    await last.click();
    await page.waitForFunction(n => document.getElementById('setTitle').textContent === 'Settings' && [...document.querySelectorAll('#setBody .set-sec')].some(s => !s.hidden && s.querySelector(':scope > h3').textContent === n), name);
    const seen = await page.evaluate(() => {
      const d = document.querySelector('#settings .dlg').getBoundingClientRect(), sec = [...document.querySelectorAll('#setBody .set-sec')].find(s => !s.hidden);
      const inside = e => { if (!e || !e.getClientRects().length) return 'absent'; const r = e.getBoundingClientRect(); return r.top >= d.top && r.bottom <= d.bottom ? 'in sight' : `at ${Math.round(r.top - d.top)} px`; };
      return { head: inside(sec.querySelector(':scope > h3')), words: inside(sec.querySelector('.set-intro') || sec.querySelector(':scope > h3').nextElementSibling), close: inside(document.getElementById('setClose')) };
    });
    assert.deepEqual(seen, { head: 'in sight', words: 'in sight', close: 'in sight' }, `the page ${name} opens at its top`);
    await page.click('#setClose');
    noErrors(ui);
  } finally { await ui.close(); }
});

// The window gets short while the button to the latest message shows, and tall again (the keyboard of a phone held
// sideways comes up and goes, a zoom): the button follows the window, not only a scroll of the conversation. Under 90 px
// of conversation it waits, and it comes back once there is room again.
test('the button to the latest message follows a window that gets short and tall again', async () => {
  const ui = await open(app, { viewport: { width: 844, height: 390 }, context: TOUCH }), page = ui.page;
  try {
    await chatWith(ui);
    await toTop(page); await sleep(300);
    const jump = () => page.evaluate(() => { const b = document.getElementById('jumpDown'), bar = document.querySelector('#main > .topbar').getBoundingClientRect();
      if (b.hidden || !b.getClientRects().length) return 'hidden'; const r = b.getBoundingClientRect(); return r.top >= bar.bottom + 8 ? 'under the top bar' : `over the top bar (${Math.round(r.top)})`; });
    assert.equal(await jump(), 'under the top bar');
    await page.setViewportSize({ width: 844, height: 200 });
    await page.waitForFunction(() => document.getElementById('scroll').clientHeight < 90);
    await sleep(200);
    assert.equal(await jump(), 'hidden', 'no button over a conversation under 90 px high');
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => document.getElementById('scroll').clientHeight >= 90);
    await sleep(200);
    assert.equal(await jump(), 'under the top bar', 'the button is back once there is room');
    noErrors(ui);
  } finally { await ui.close(); }
});

// IMPROVE4 note 20 (gui-2 of the review of 0cd4726): many attachments no longer push the message box out of the window.
// The chips scroll within a strip of their own (at most 30 % of the window and 168 px, 66 px in a window no higher than
// 500 px), so the conversation keeps its room, the box and Send stay in sight, and Tab still reaches every Remove, which
// scrolls into view. Seen failing at 5a0c459: ten chips took 472 px, the conversation had 0 px at 390x450, and the box
// and Send were out of the window (probe z20 of the review). In the fix round of the step the strip of a short window
// shows one row and the top of the next, so that it is seen that there are more: with two whole rows (88 px) nothing
// showed that eight more files were there (probe p2 of the check of the step: {wholeChips:2, chipsCutAtBottom:0}).
test('ten attachments scroll within their strip: the conversation keeps its room and the box and Send stay in sight', async () => {
  for (const vp of [{ width: 390, height: 450 }, { width: 844, height: 390 }]) {
    const ui = await open(app, { viewport: vp, context: TOUCH }), page = ui.page;
    try {
      await chatWith(ui, 2);
      await page.setInputFiles('#file', Array.from({ length: 10 }, (_, i) => ({ name: `attached-file-${i + 1}.txt`, mimeType: 'text/plain', buffer: Buffer.from(`File ${i + 1}.`) })));
      await page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 10);
      await page.focus('#input'); await sleep(200);
      const m = await page.evaluate(() => { const c = document.getElementById('chips'); return { scrolls: c.scrollHeight > c.clientHeight, chips: c.clientHeight, thread: document.getElementById('scroll').clientHeight }; });
      assert.ok(m.scrolls, `${vp.width}x${vp.height}: the chips scroll within themselves ${JSON.stringify(m)}`);
      // A chip shows in part at the foot of the strip: there are more below it.
      const cut = await page.evaluate(() => { const c = document.getElementById('chips'), b = c.getBoundingClientRect().bottom - c.clientTop;
        return [...c.querySelectorAll('.chip')].filter(x => { const r = x.getBoundingClientRect(); return r.top < b - 4 && r.bottom > b + 1; }).length; });
      assert.ok(cut > 0, `${vp.width}x${vp.height}: a chip shows in part at the foot of the strip, so it is seen that there are more`);
      assert.ok(m.thread >= 80, `${vp.width}x${vp.height}: the conversation has ${m.thread} px`);
      assert.ok(await inWindow(page, '#input') && await inWindow(page, '#send'), `${vp.width}x${vp.height}: the message box and Send are in the window`);
      // Tab from the first Remove reaches each of them, and each comes into view in the strip as it gets the focus.
      await page.focus('#chips .chip button[aria-label^="Remove "]');
      const seen = [];
      for (let i = 0; i < 10; i++) {
        const at = await page.evaluate(() => { const a = document.activeElement, c = document.getElementById('chips').getBoundingClientRect(), r = a.getBoundingClientRect();
          return { name: a.getAttribute('aria-label'), shown: r.top >= c.top - 1 && r.bottom <= c.bottom + 1 && r.top >= 0 && r.bottom <= innerHeight }; });
        seen.push(at.name);
        assert.ok(at.shown, `${vp.width}x${vp.height}: ${at.name} is in view when it has the focus`);
        await page.keyboard.press('Tab');
      }
      assert.deepEqual(seen, Array.from({ length: 10 }, (_, i) => `Remove attached-file-${i + 1}.txt`));
      noErrors(ui);
    } finally { await ui.close(); }
  }
});
