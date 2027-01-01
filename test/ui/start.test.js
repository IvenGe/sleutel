'use strict';
// The start of the page: every module loads, main.js wires what the page needs, and nothing logs an error, on a
// computer and on a phone; and the welcome of an account without chats (ui/welcome.js). With a Sleutel of its own (see
// lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/start.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app;
before(async () => { app = await stack(); });
after(async () => { if (app) await app.stop(); await done(); });

// What the browser logs for a request that a pretend service refuses: not an error of the page.
const LOAD = /^Failed to load resource: (net::ERR_CONNECTION_REFUSED|net::ERR_FAILED|the server responded with a status of 40[01] )/;
// The ids that ui/events.js wires when the page loads: every one is there.
const WIRED = ['openSettings', 'keyHintBtn', 'setClose', 'setSave', 'exportBtn', 'importBtn', 'importFile', 'wipeBtn', 'pnClose', 'syncNow', 'signOut'];

test('the page starts without a page error and wires everything, on a computer and on a phone', async () => {
  for (const viewport of [{ width: 1280, height: 860 }, { width: 390, height: 844 }]) {
    const ui = await open(app, { viewport }), p = ui.page, phone = viewport.width < 800;
    try {
      assert.deepEqual(await p.evaluate(ids => ids.filter(id => !document.getElementById(id)), WIRED), [], 'ids that ui/events.js wires');
      const state = () => p.evaluate(() => {
        const d = document.getElementById('settings'), a = document.activeElement, on = document.querySelector('#setTabs .set-tab.is-on');
        return { open: d.open, list: d.classList.contains('is-index'), page: on ? on.id.replace(/^tab-/, '') : null, focus: a && a.id };
      });
      const closed = () => p.waitForFunction(() => !document.getElementById('settings').open);
      // The gear: General on a computer, the list of pages on a phone (where the gear is at the foot of the sidebar).
      if (phone) { await p.click('#openSide'); await p.waitForFunction(() => document.getElementById('side').getBoundingClientRect().left >= -0.5); }
      await p.click('#openSettings'); await p.waitForSelector('#settings[open]');
      assert.deepEqual(await state(), phone ? { open: true, list: true, page: null, focus: 'tab-general' } : { open: true, list: false, page: 'general', focus: 'tab-general' });
      // X closes it.
      await p.click('#setClose'); await closed();
      // The key hint opens Models & keys at the Anthropic key (it shows while no service is ready; here it is clicked
      // as it would be then).
      await p.evaluate(() => document.getElementById('keyHintBtn').click());
      await p.waitForFunction(() => document.activeElement && document.activeElement.id === 'key-anthropic');
      assert.deepEqual(await state(), { open: true, list: false, page: 'models', focus: 'key-anthropic' });
      if (phone) assert.equal(await p.textContent('#setTitle'), 'Models & keys');
      // Done closes it.
      await p.click('#setSave'); await closed();
      // The side panel closes with its own button.
      await p.evaluate(async () => { const { openPanel } = await import('/app/ui/panel.js'); openPanel('A panel', b => { b.textContent = 'Its body'; }); });
      await p.waitForSelector('#panel[open]');
      await p.click('#pnClose');
      await p.waitForFunction(() => !document.getElementById('panel').open);
      assert.deepEqual(ui.errors.filter(e => !LOAD.test(e)), [], phone ? 'on a phone' : 'on a computer');
    } finally { await ui.close(); }
  }
});

/* ================= the welcome of an account without chats (ui/welcome.js) ================= */
// Every tab below is opened with the welcome (lib.js hides it for every other test). They run in this order: the account
// has no chat until the third one sends a message, and the last two need that chat.

// What the welcome shows: where it stands, its sentences and its buttons; null when it is not there.
const welcome = p => p.evaluate(() => {
  const w = document.getElementById('welcome');
  if (!w) return null;
  const hide = w.querySelector('button[aria-label="Hide the welcome"]');
  return { inHome: !!w.parentElement && w.parentElement.id === 'home', afterSub: !!w.previousElementSibling && w.previousElementSibling.id === 'homeSub',
    shown: w.getClientRects().length > 0, text: [...w.querySelectorAll('p')].map(x => x.textContent), buttons: [...w.querySelectorAll('button')].map(b => b.textContent.trim()), hide: hide && hide.textContent };
});
const account = p => p.evaluate(() => localStorage.getItem('sleutel.account'));

test('an account without chats is welcomed under the greeting: where its chats are kept, and what to start with', async () => {
  const ui = await open(app, { welcome: true }), p = ui.page;
  try {
    // Computer only where the server has the sandbox (it says so when asked: the page asks once it is signed in).
    const want = ['Add files or photos', 'Add to project', ...(app.sandbox ? ['Computer'] : []), 'Install as an app', 'Hide'];
    await p.waitForFunction(n => { const w = document.getElementById('welcome'); return !!w && w.querySelectorAll('button').length === n; }, want.length);
    assert.deepEqual(await welcome(p), { inHome: true, afterSub: true, shown: true,
      text: [`Your chats are kept on this Sleutel server, signed in as ${app.email}.`, 'Start with:'], buttons: want, hide: 'Hide' });
    // Shift+Tab from the message box reaches its buttons, the last one first.
    await p.focus('#input');
    const met = [];
    for (let i = 0; i < want.length; i++) {
      await p.keyboard.press('Shift+Tab');
      met.push(await p.evaluate(() => { const a = document.activeElement; return a.closest('#welcome') ? a.textContent.trim() : a.id || a.tagName; }));
    }
    assert.deepEqual(met, want.slice().reverse());
    assert.deepEqual(ui.errors.filter(e => !LOAD.test(e)), []);
  } finally { await ui.close(); }
});

test('a starter that opens a menu says so, and Esc in its menu gives the focus back to that starter', async () => {
  const ui = await open(app, { welcome: true }), p = ui.page;
  try {
    await p.waitForSelector('#welcome');
    const popups = await p.$$eval('#welcome .welcome-btn', bs => bs.map(b => [b.textContent.trim(), b.getAttribute('aria-haspopup')]));
    assert.deepEqual(popups.find(([t]) => t === 'Add to project'), ['Add to project', 'menu']);
    assert.deepEqual(popups.find(([t]) => t === 'Add files or photos'), ['Add files or photos', null]);
    assert.deepEqual(popups.find(([t]) => t === 'Install as an app'), ['Install as an app', null]);
    const starter = p.locator('#welcome .welcome-btn', { hasText: 'Add to project' });
    await starter.focus(); await p.keyboard.press('Enter');
    await p.waitForSelector('.menu');
    await p.waitForFunction(() => document.activeElement && !!document.activeElement.closest('.menu'));
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.menu'));
    assert.equal(await p.evaluate(() => { const a = document.activeElement; return a && a.closest('#welcome') ? a.textContent.trim() : a && (a.id || a.tagName); }), 'Add to project');
  } finally { await ui.close(); }
});

test('Hide takes the welcome away, the focus goes to the message box, and a reload keeps it away', async () => {
  const ui = await open(app, { welcome: true }), p = ui.page;
  try {
    await p.waitForSelector('#welcome');
    await p.click('#welcome button[aria-label="Hide the welcome"]');
    await p.waitForFunction(() => !document.getElementById('welcome'));
    assert.equal(await p.evaluate(() => document.activeElement.id), 'input');
    const acct = await account(p);
    assert.equal(await p.evaluate(a => localStorage.getItem('sleutel.u.' + a + '.welcome'), acct), 'hidden');
    await ui.reload(); await sleep(400);
    assert.equal(await welcome(p), null);
  } finally { await ui.close(); }
});

test('after the first message and New chat the welcome is gone, also after a reload', async () => {
  const ui = await open(app, { welcome: true }), p = ui.page;
  try {
    await p.waitForSelector('#welcome');
    await ui.say('say: Hello there'); await ui.reply(/Hello there/);
    await p.click('#newChat');
    await p.waitForFunction(() => document.getElementById('main').classList.contains('is-home'));
    assert.equal(await welcome(p), null);
    await ui.reload(); await sleep(400);
    assert.equal(await welcome(p), null);
  } finally { await ui.close(); }
});

test('a new device of an account that has a chat never shows the welcome, also while its first pull is under way', async () => {
  const ui = await open(app, { welcome: true }), p = ui.page;
  try {
    // The tab becomes a device as new: nothing of Sleutel in its storage. From the first paint on, over the reload of its
    // sign-in, the welcome is watched, and the first pull of the account is held 2 s.
    await ui.ctx.addInitScript(() => {
      new MutationObserver(() => { const w = document.getElementById('welcome'); if (w && w.getClientRects().length) try { sessionStorage.setItem('welcomeSeen', '1'); } catch {} })
        .observe(document, { childList: true, subtree: true, attributes: true });
    });
    let held = 0;
    await ui.ctx.route(/\/api\/sync\?/, async r => { if (r.request().method() === 'GET' && !held++) await sleep(2000); await r.continue().catch(() => {}); });
    await p.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await p.reload(); await ui.ready(); await sleep(400);
    assert.ok(held > 0, 'the first pull was held');
    assert.equal(await p.evaluate(() => window.__sl.chats.filter(c => !c.private).length), 1);
    assert.deepEqual([await p.evaluate(() => sessionStorage.getItem('welcomeSeen')), await welcome(p)], [null, null]);
  } finally { await ui.close(); }
});

test('a page without an account says its chats are kept in this browser', async () => {
  const ui = await open(app, { welcome: true }), p = ui.page;
  try {
    await ui.ctx.addInitScript(() => { try { localStorage.removeItem('sleutel.account'); } catch {} });
    await ui.ctx.route(/\/api\/me(\?|$)/, r => r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"Not found"}' }));
    await p.reload();
    await p.waitForFunction(() => document.getElementById('welcome'), null, { timeout: 30000 });
    const w = await welcome(p);
    assert.deepEqual([w.shown, w.text, w.buttons], [true, ['Your chats are kept in this browser.', 'Start with:'], ['Add files or photos', 'Add to project', 'Install as an app', 'Hide']]);
  } finally { await ui.close(); }
});

// On a small phone the start screen of an account without chats holds the greeting, the welcome and the message box. The
// greeting never slips under the top bar (the button of the sidebar is there): not with a long name, nor with the
// keyboard up, when the start screen scrolls instead. On a computer it stands where it stood, at most 26 px lower (half
// the top bar): the look of 1697212 is put back for a moment with inline styles to compare. This test has a Sleutel of
// its own, whose account has no chat, so that the welcome shows.
test('the welcome keeps its greeting below the top bar on a 360x640 phone, with a name and with the keyboard up', async () => {
  const own = await stack();
  try {
    const ui = await open(own, { viewport: { width: 360, height: 640 }, context: { isMobile: true, hasTouch: true }, welcome: true }), p = ui.page;
    try {
      const at = () => p.evaluate(() => {
        const m = document.getElementById('main'), g = document.querySelector('#home .greet').getBoundingClientRect(), bar = document.querySelector('#main > .topbar').getBoundingClientRect();
        return { greet: Math.round(g.top), bar: Math.round(bar.bottom), scrolls: m.scrollHeight > m.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(m).overflowY) };
      });
      const shown = name => p.waitForFunction(n => { const w = document.getElementById('welcome'); return w && w.getClientRects().length && document.getElementById('greetText').textContent.endsWith(n); }, name, { timeout: 30000 });
      await shown('');
      await ui.sl(async () => { const sl = window.__sl; sl.S.name = 'Alexandra Example'; sl.saveSettings(); await sl.sync.pull(); });
      await ui.reload(); await shown(', Alexandra Example'); await sleep(300);
      const phone = await at();
      assert.ok(phone.greet >= phone.bar, `at 360x640 the greeting starts at ${phone.greet} px, under the top bar that ends at ${phone.bar} px`);
      // The keyboard up: 400 px of the height are left.
      await p.setViewportSize({ width: 360, height: 400 }); await sleep(300);
      await p.evaluate(() => { document.getElementById('main').scrollTop = 0; });
      const keyboard = await at();
      assert.ok(keyboard.greet >= keyboard.bar, `with the keyboard up the greeting starts at ${keyboard.greet} px, under the top bar that ends at ${keyboard.bar} px`);
      assert.ok(keyboard.scrolls, 'with the keyboard up the start screen scrolls');
    } finally { await ui.close(); }
    const desk = await open(own, { viewport: { width: 1280, height: 800 }, welcome: true }), d = desk.page;
    try {
      await d.waitForFunction(() => { const w = document.getElementById('welcome'); return w && w.getClientRects().length && /Alexandra Example$/.test(document.getElementById('greetText').textContent); }, null, { timeout: 30000 });
      const top = () => d.evaluate(() => Math.round(document.querySelector('#home .greet').getBoundingClientRect().top));
      const now = await top(), bar = await d.evaluate(() => Math.round(document.querySelector('#main > .topbar').getBoundingClientRect().bottom));
      // 1697212: the top bar stood over the start screen (out of the flow) and the greeting and the box were centred in
      // the whole height.
      const parts = ['#main', '#main > .topbar', '#home', '#main > .composer-wrap'];
      await d.evaluate(sel => { const [m, b, h, c] = sel.map(s => document.querySelector(s));
        Object.assign(m.style, { justifyContent: 'center', overflowY: 'visible' }); Object.assign(b.style, { position: 'absolute' });
        h.style.marginTop = '0px'; c.style.marginBottom = '0px'; }, parts);
      const was = await top();
      await d.evaluate(sel => sel.forEach(s => document.querySelector(s).removeAttribute('style')), parts);
      assert.ok(now >= bar, `on a computer the greeting starts at ${now} px, under the top bar that ends at ${bar} px`);
      assert.ok(now >= was && now - was <= 26, `on a computer the greeting moved from ${was} px to ${now} px`);
      assert.deepEqual(desk.errors.filter(e => !LOAD.test(e)), []);
    } finally { await desk.close(); }
  } finally { await own.stop(); }
});

// When the start screen is taller than the window and scrolls (the welcome with a name on a small phone, the keyboard
// up, a low window on a computer), the top bar stays at the top of the screen, where its buttons can be used: Show
// sidebar on a phone and Private on both. Before, it scrolled away with the greeting. This test has a Sleutel of its
// own, whose account has no chat, so that the welcome shows.
test('the top bar of the start screen stays in sight while the start screen scrolls', async () => {
  const own = await stack();
  try {
    const bar = p => p.evaluate(() => {
      const m = document.getElementById('main'), b = document.querySelector('#main > .topbar').getBoundingClientRect();
      const hits = ['openSide', 'privBtn'].filter(id => document.getElementById(id).getClientRects().length).map(id => {
        const r = document.getElementById(id).getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return [id, !!at && !!at.closest('#' + id)];
      });
      return { scrolled: Math.round(m.scrollTop), top: Math.round(b.top), bottom: Math.round(b.bottom), hits };
    });
    for (const [width, height, touch] of [[360, 400, true], [320, 568, true], [1280, 500, false]]) {
      const ui = await open(own, { viewport: { width, height }, ...(touch ? { context: { isMobile: true, hasTouch: true } } : {}), welcome: true }), p = ui.page;
      try {
        await ui.sl(async () => { const sl = window.__sl; sl.S.name = 'Alexandra Example'; sl.saveSettings(); await sl.sync.pull(); });
        await ui.reload();
        await p.waitForFunction(() => { const w = document.getElementById('welcome'); return w && w.getClientRects().length && /Alexandra Example$/.test(document.getElementById('greetText').textContent); }, null, { timeout: 30000 });
        await sleep(300);
        const rest = await bar(p);
        // The message box taken, and the start screen scrolled down to it as a phone does when the keyboard comes up.
        await p.focus('#input'); await p.evaluate(() => { const m = document.getElementById('main'); m.scrollTop = m.scrollHeight; }); await sleep(200);
        const end = await bar(p);
        assert.ok(end.scrolled > 0, `at ${width}x${height} the start screen scrolls: ${JSON.stringify(end)}`);
        assert.deepEqual([end.top, end.bottom], [rest.top, rest.bottom], `at ${width}x${height} the top bar stays where it was: ${JSON.stringify({ rest, end })}`);
        assert.equal(rest.top, 0);
        assert.ok(end.hits.length >= (touch ? 2 : 1) && end.hits.every(h => h[1]), `at ${width}x${height} the buttons of the top bar can be used: ${JSON.stringify(end.hits)}`);
        assert.deepEqual(ui.errors.filter(e => !LOAD.test(e)), []);
      } finally { await ui.close(); }
    }
  } finally { await own.stop(); }
});

// With the top bar sticky on the start screen, a control that the keyboard's focus brings into view while the start
// screen scrolls is never left under the bar, where it could not be seen (WCAG 2.4.11): the start screen keeps the
// bar's height free at its top when it scrolls to a control (scroll-padding-top). Merge of IMPROVE2 part 4, the recheck's
// nit. This test has a Sleutel of its own, whose account has no chat, so that the welcome shows.
test('on a short phone the keyboard never leaves the focused control under the top bar of the start screen', async () => {
  const own = await stack();
  try {
    const ui = await open(own, { viewport: { width: 360, height: 400 }, context: { isMobile: true, hasTouch: true }, welcome: true }), p = ui.page;
    try {
      await ui.sl(async () => { const sl = window.__sl; sl.S.name = 'Alexandra Example'; sl.saveSettings(); await sl.sync.pull(); });
      await ui.reload();
      await p.waitForFunction(() => { const w = document.getElementById('welcome'); return w && w.getClientRects().length && /Alexandra Example$/.test(document.getElementById('greetText').textContent); }, null, { timeout: 30000 });
      await sleep(300);
      const where = () => p.evaluate(() => {
        const a = document.activeElement, r = a.getBoundingClientRect(), bar = document.querySelector('#main > .topbar').getBoundingClientRect();
        return { name: a.id || a.getAttribute('aria-label') || a.textContent.trim().slice(0, 30), top: Math.round(r.top), bar: Math.round(bar.bottom), inBar: !!a.closest('.topbar') };
      });
      await p.focus('#input'); await sleep(150);
      const seen = [];
      for (let i = 0; i < 6; i++) {
        await p.keyboard.press('Shift+Tab'); await sleep(120);
        const w = await where(); seen.push(w);
        if (!w.inBar) assert.ok(w.top >= w.bar - 1, `Shift+Tab ${i + 1} left ${w.name} at ${w.top} px, under the top bar that ends at ${w.bar} px: ${JSON.stringify(seen)}`);
      }
      assert.deepEqual(ui.errors.filter(e => !LOAD.test(e)), []);
    } finally { await ui.close(); }
  } finally { await own.stop(); }
});
