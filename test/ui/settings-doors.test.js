'use strict';
// The ways into Settings at one of its parts (ui/settings-pages.js openSettingsAt, ui/settings.js openKeyFor): a button
// that names a setting opens Settings on the page that holds it, once that page is filled, with the focus on the field
// and the field marked for a moment. And the ways through it: the rail beside every page, the keyboard, and the index
// of a long page. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/settings-doors.test.js
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// Where Settings is: open or not, the page it shows, the element with the focus, whether that element is in a part that
// is marked, and whether it can be seen in the page.
const where = (p = page) => p.evaluate(() => {
  const d = document.getElementById('settings'), a = document.activeElement, on = document.querySelector('#setTabs .set-tab.is-on');
  const marked = [...document.querySelectorAll('#settings .is-flash')].some(m => m.contains(a)), body = document.getElementById('setBody').getBoundingClientRect();
  const r = a && a.getBoundingClientRect(), seen = !!r && r.height > 0 && r.top >= body.top - 1 && r.bottom <= body.bottom + 1;
  return { open: d.open, page: on ? on.id.replace(/^tab-/, '') : null, focus: a ? a.id || a.getAttribute('aria-label') || a.tagName : null, marked, seen };
});
async function closeSettings(p = page) {
  await p.evaluate(() => { if (document.getElementById('settings').open) document.getElementById('setClose').click(); });
  await p.waitForFunction(() => !document.getElementById('settings').open);
}
// Each test starts with Settings closed, also when the test before it failed with Settings open.
beforeEach(() => closeSettings());
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const item = (label, p = page) => p.locator('.menu button', { hasText: new RegExp('^' + esc(label)) });
// Waits until the field with this id has the focus.
const focusOn = (id, p = page) => p.waitForFunction(i => document.activeElement && document.activeElement.id === i, id, { timeout: 10000 });
const OPEN_AT = field => ({ open: true, page: 'models', focus: field, marked: true, seen: true });
// What the browser logs for a request that a pretend service refuses: not an error of the page.
const LOAD = /^Failed to load resource: (net::ERR_CONNECTION_REFUSED|net::ERR_FAILED|the server responded with a status of 40[01] )/;

test('Add an OpenAI key in the model menu opens Models & keys at the OpenAI key field, focused and marked', async () => {
  await page.click('#modelBtn'); await item('Add an OpenAI key').click();
  await focusOn('key-openai');
  assert.deepEqual(await where(), OPEN_AT('key-openai'));
  await closeSettings();
});

test('Add a DeepSeek key in the model menu opens the DeepSeek key field', async () => {
  await page.click('#modelBtn'); await item('Add a DeepSeek key').click();
  await focusOn('key-deepseek');
  assert.deepEqual(await where(), OPEN_AT('key-deepseek'));
  await closeSettings();
});

test('Connect a local model in the model menu opens the local model address', async () => {
  await page.click('#modelBtn'); await item('Connect a local model').click();
  await focusOn('fLocal');
  assert.deepEqual(await where(), OPEN_AT('fLocal'));
  await closeSettings();
});

test('the key hint under the message box opens the Anthropic key field', async () => {
  // The hint shows while no service is ready; here Claude is included by the site, so it is clicked as the hint would be.
  await page.evaluate(() => document.getElementById('keyHintBtn').click());
  await focusOn('key-anthropic');
  assert.deepEqual(await where(), OPEN_AT('key-anthropic'));
  await closeSettings();
});

test('the doors of Multi-agent, Save tokens, Canvas and the image card open their key or local-model field', async () => {
  // Multi-agent › Mix AI services: a service without a key leads to its key field.
  await page.click('#attach'); await item('Multi-agent').click(); await item('Mix AI services').click();
  await item('OpenAI').click();
  await focusOn('key-openai'); assert.deepEqual(await where(), OPEN_AT('key-openai'), 'Multi-agent › OpenAI');
  await closeSettings();
  await ui.sl(() => { window.__sl.S.council.mix = false; window.__sl.saveSettings(); });

  // Save tokens without a local model.
  await page.click('#attach'); await item('Save tokens').click(); await item('Connect a local model first').click();
  await focusOn('fLocal'); assert.deepEqual(await where(), OPEN_AT('fLocal'), 'Save tokens › Connect a local model first');
  await closeSettings();

  // The canvas asks the model of the chat; a model whose service has no key leads to that key.
  await ui.sl(() => {
    const sl = window.__sl, c = { id: 'chat-canvas-door', title: 'Notes', pinned: false, createdAt: Date.now(), updatedAt: Date.now(), messages: [],
      canvas: { open: true, kind: 'doc', title: 'Notes', versions: [{ text: 'Roses want sun.' }], vi: 0 } };
    sl.chats.unshift(c); sl.saveChats(); sl.openChat(c.id);
    window.modelBefore = [sl.S.provider, sl.S.model]; sl.S.provider = 'deepseek'; sl.S.model = 'deepseek-chat';
  });
  await page.fill('.cv-foot textarea', 'Make it shorter'); await page.press('.cv-foot textarea', 'Enter');
  await focusOn('key-deepseek'); assert.deepEqual(await where(), OPEN_AT('key-deepseek'), 'the canvas');
  await closeSettings();
  await ui.sl(() => { const sl = window.__sl, c = sl.chats.find(x => x.id === 'chat-canvas-door'); c.canvas.open = false; [sl.S.provider, sl.S.model] = window.modelBefore; sl.saveChats(); sl.saveSettings(); });

  // A picture in a reply needs an OpenAI key: its card says so, with a way to the key.
  await page.click('#newChat'); await ui.say('say: Here it is.\n\n```image\nA red bicycle by a canal\n```'); await ui.reply(/Here it is/);
  await page.locator('.vis-err button', { hasText: 'Open settings' }).click();
  await focusOn('key-openai'); assert.deepEqual(await where(), OPEN_AT('key-openai'), 'the image card');
  await closeSettings();
});

test('a door to a field that a fill creates (Gemini, OpenRouter) waits for the fill', async () => {
  for (const p of ['gemini', 'openrouter']) {
    // The fill of Models & keys draws the field: before it runs the field is not there, and the door is done once it is.
    await page.evaluate(() => { document.getElementById('setServices').textContent = ''; });
    assert.equal(await page.evaluate(id => !!document.getElementById(id), 'key-' + p), false);
    await ui.sl(q => window.__sl.openKeyFor(q), p);
    assert.deepEqual(await where(), OPEN_AT('key-' + p), p);
    await closeSettings();
  }
});

test('a door whose target is absent falls back to its section, then to the top of its page', async () => {
  // An added AI that is gone: its row is not there, so its section (Add a service) is shown and its first control
  // focused: Show keys, the action in its head.
  await ui.sl(() => window.__sl.openSettingsAt('key-gone-service'));
  const sec = await page.evaluate(() => {
    const a = document.activeElement, s = a && a.closest('.set-section');
    return { title: s && s.querySelector('.set-section-title').textContent, marked: !!s && s.classList.contains('is-flash'), focus: a && a.id };
  });
  assert.deepEqual(sec, { title: 'Add a service', marked: true, focus: 'keyShow' });
  assert.equal((await where()).page, 'models');
  await closeSettings();
  // Lock when idle is only drawn while encryption is on, and its section is left out without it: a door to it opens the
  // page at its top, with the focus on its button in the rail.
  await page.evaluate(() => { document.getElementById('setBody').scrollTop = 0; });
  await ui.sl(() => window.__sl.openSettingsAt('idleLock'));
  const top = await where(); delete top.seen;            // the rail is beside the page: whether it is "in view" says nothing here
  assert.deepEqual(top, { open: true, page: 'security', focus: 'tab-security', marked: false });
  assert.equal(await page.evaluate(() => document.getElementById('setBody').scrollTop), 0);
  await closeSettings();
});

test('old page ids (memory, auto, privacy) open their new pages, and an unknown id shows General', async () => {
  for (const [old, now] of [['memory', 'personal'], ['auto', 'computer'], ['privacy', 'security'], ['no-such-page', 'general']]) {
    await ui.sl(t => window.__sl.openSettingsTab(t), old);
    const shown = await page.evaluate(() => ({ tab: document.querySelector('#setTabs .set-tab.is-on').id, pages: [...document.querySelectorAll('#settings .set-sec')].filter(s => !s.hidden).map(s => s.id) }));
    assert.deepEqual(shown, { tab: 'tab-' + now, pages: ['sec-' + now] }, old);
  }
  // A part that no page holds opens Settings on General as well.
  await closeSettings();
  await ui.sl(() => window.__sl.openSettingsAt('no-such-part'));
  assert.equal((await where()).page, 'general');
  await closeSettings();
});

test('on a phone the gear opens the page list, a door opens its page with the back button, and back returns to that page\'s row', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 } }), p = phone.page;
  try {
    const state = () => p.evaluate(() => {
      const d = document.getElementById('settings'), a = document.activeElement, seen = n => !!n && n.getClientRects().length > 0;
      return { list: d.classList.contains('is-index'), rail: seen(document.getElementById('setTabs')), body: seen(document.getElementById('setBody')),
        title: document.getElementById('setTitle').textContent, back: seen(document.getElementById('setBack')), focus: a && a.id };
    });
    // The gear is at the foot of the sidebar, which a phone keeps closed until it is shown.
    await p.click('#openSide');
    await p.waitForFunction(() => document.getElementById('side').getBoundingClientRect().left >= -0.5);
    await p.click('#openSettings'); await p.waitForSelector('#settings[open]');
    assert.deepEqual(await state(), { list: true, rail: true, body: false, title: 'Settings', back: false, focus: 'tab-general' });
    await closeSettings(p);
    await p.click('#modelBtn'); await item('Add an OpenAI key', p).click();
    await focusOn('key-openai', p);
    assert.deepEqual(await state(), { list: false, rail: false, body: true, title: 'Models & keys', back: true, focus: 'key-openai' });
    await p.click('#setBack');
    await p.waitForFunction(() => document.getElementById('settings').classList.contains('is-index'));
    assert.deepEqual(await state(), { list: true, rail: true, body: false, title: 'Settings', back: false, focus: 'tab-models' });
    await closeSettings(p);
    assert.deepEqual(phone.errors.filter(e => !LOAD.test(e)), []);
  } finally { await phone.close(); }
});

// The button that was pressed stands on the page that is left, which is hidden: the focus goes where the rail puts it,
// to the page that is shown, and not out of sight, where a screen reader says nothing of the new page.
test('a button of At a glance shows its page with the focus on that page, as the rail does: its button on a computer, back on a phone', async () => {
  for (const [id, how, tab] of [['glanceModels', 'Enter', 'models'], ['glanceStorage', 'Space', 'storage'], ['glanceTools', 'click', 'tools']]) {
    await page.evaluate(() => window.__sl.openSettingsTab('general')); await page.waitForSelector('#' + id);
    if (how === 'click') await page.click('#' + id); else { await page.focus('#' + id); await page.keyboard.press(how); }
    await focusOn('tab-' + tab);
    assert.equal((await where()).page, tab, id);
    await closeSettings();
  }
  const phone = await open(app, { viewport: { width: 390, height: 844 } }), p = phone.page;
  try {
    await p.evaluate(() => window.__sl.openSettingsTab('general')); await p.waitForSelector('#glanceComputer');
    await p.focus('#glanceComputer'); await p.keyboard.press('Enter');
    await focusOn('setBack', p);
    assert.equal(await p.textContent('#setTitle'), 'Computer');
    await closeSettings(p);
    assert.deepEqual(phone.errors.filter(e => !LOAD.test(e)), []);
  } finally { await phone.close(); }
});

test('after an environment edit or a task\'s Run, its rows repaint on their new page', async () => {
  // Environments: on Computer (it was Automation). An environment changed in code repaints its row through refreshPart,
  // as the features call it; a part on another page leaves the page as it is.
  await ui.sl(() => window.__sl.openSettingsTab('computer'));
  await page.waitForSelector('#setSandbox .pn-row');
  const rows = () => page.evaluate(() => [...document.querySelectorAll('#setSandbox .pn-row .pn-main b')].map(b => b.textContent));
  await ui.sl(async () => {
    const S = window.__sl.S; if (!Array.isArray(S.sandbox.envs)) S.sandbox.envs = [];
    S.sandbox.envs.push({ id: 'e-door', name: 'Garden project', image: 'base', scope: 'chat', storage: 'ram', net: 'none' }); window.__sl.saveSettings();
    await window.__sl.refreshPart('setTasks');                // another page: nothing is filled again
  });
  assert.ok(!(await rows()).includes('Garden project'), 'a part on another page does not fill this page again');
  await ui.sl(() => window.__sl.refreshPart('setSandbox'));
  await page.waitForFunction(() => [...document.querySelectorAll('#setSandbox .pn-row .pn-main b')].some(b => b.textContent === 'Garden project'));
  // Through the editor: Options › Edit, a new name, Save environment.
  if (app.sandbox) {
    const row = page.locator('#setSandbox .pn-row').filter({ hasText: 'Garden project' });
    await row.getByRole('button', { name: 'Options for Garden project', exact: true }).click(); await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
    await page.waitForSelector('#editor[open]');
    await page.fill('#ed-name', 'Garden website'); await page.click('#edSave');
    await page.waitForFunction(() => [...document.querySelectorAll('#setSandbox .pn-row .pn-main b')].some(b => b.textContent === 'Garden website'), null, { timeout: 10000 });
    assert.equal((await where()).page, 'computer');
  }
  await closeSettings();

  // Scheduled tasks: on a page of their own. Run now runs the task on the server, and its row says it was done.
  const tz = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  await page.evaluate(async t => {
    await fetch('/api/tasks', { method: 'PUT', headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify({ tasks: [{ id: 'task-door', title: 'Water the roses',
      prompt: 'say: The roses are watered.', time: '08:00', repeat: 'daily', tz: t, provider: 'anthropic', model: 'claude-sonnet-5', web: false, enabled: false }] }) });
  }, tz);
  await ui.sl(() => window.__sl.openTasks());
  const task = page.locator('#setTasks .pn-row').filter({ hasText: 'Water the roses' });
  await task.waitFor();
  assert.ok(!/Last run/.test(await task.innerText()), 'not run yet');
  await task.locator('button', { hasText: 'Run now' }).click();
  await page.waitForFunction(() => { const r = [...document.querySelectorAll('#setTasks .pn-row')].find(x => /Water the roses/.test(x.textContent)); return !!r && /Last run: done/.test(r.textContent) && /Run now/.test(r.textContent); }, null, { timeout: 30000 });
  assert.equal((await where()).page, 'tasks');
  await closeSettings();
  await sleep(100);
});

test('a door right after Settings closed keeps its field focused, and closing gives the focus back to what opened Settings', async () => {
  // The browser tells a dialog that it closed a moment after it closed. A door in that moment opens Settings again, and
  // that late word of the close before must not take the focus away from the door's field. The button that opened
  // Settings is gone by then (as when the card it was on is drawn again), so the focus is still in Settings as it closes.
  const focus = await page.evaluate(async () => {
    const b = document.createElement('button'); b.textContent = 'Open settings'; document.body.appendChild(b); b.focus();
    await window.__sl.openKeyFor('openai');
    b.remove();
    document.getElementById('setClose').click();
    await window.__sl.openKeyFor('deepseek');
    await new Promise(r => setTimeout(r, 100));
    return document.activeElement && document.activeElement.id;
  });
  assert.equal(focus, 'key-deepseek');
  await closeSettings();
  // What opened Settings is gone: on a computer the message box gets the focus.
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'input');
});

test('a field that a door marks again while its mark still shows keeps the new mark its full time', async () => {
  const marks = await page.evaluate(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms)), marked = () => !!document.querySelector('#settings .is-flash #key-openai');
    await window.__sl.openKeyFor('openai');
    const first = marked();
    await wait(600);
    await window.__sl.openKeyFor('openai');
    await wait(700);                                   // past the end of the first mark, within the second
    return { first, second: marked() };
  });
  assert.deepEqual(marks, { first: true, second: true });
  await closeSettings();
});

test('while no service is ready, + › Settings, the gear and Ctrl+, open the Anthropic key field, on a computer and on a phone', async () => {
  // A Sleutel of its own whose site includes no Claude: no key of the site and no hand-made road (see claude.test.js).
  const bare = await stack({ env: { SITE_ANTHROPIC_KEY: '' } });
  bare.model.handMade(false);
  try {
    for (const viewport of [{ width: 1280, height: 860 }, { width: 390, height: 844 }]) {
      const u = await open(bare, { viewport }), p = u.page, size = `${viewport.width}x${viewport.height}`;
      try {
        await p.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
        await p.waitForFunction(() => !window.__sl.claude || window.__sl.claude.state !== 'asking', null, { timeout: 20000 });
        assert.equal(await p.locator('#userState').innerText(), 'Add API key', size + ': no service is ready');
        await p.click('#attach'); await item('Settings', p).click();
        await focusOn('key-anthropic', p);
        assert.deepEqual(await where(p), OPEN_AT('key-anthropic'), size + ': + › Settings');
        assert.equal(await p.evaluate(() => document.getElementById('settings').classList.contains('is-index')), false, size + ': a page, not the list of pages');
        await closeSettings(p);
        await p.focus('#input'); await p.keyboard.press('Control+Comma');
        await focusOn('key-anthropic', p);
        assert.deepEqual(await where(p), OPEN_AT('key-anthropic'), size + ': Ctrl+,');
        await closeSettings(p);
        // The gear is at the foot of the sidebar, which a phone keeps closed until it is shown.
        if (viewport.width < 800) { await p.click('#openSide'); await p.waitForFunction(() => document.getElementById('side').getBoundingClientRect().left >= -0.5); }
        await p.click('#openSettings');
        await focusOn('key-anthropic', p);
        assert.deepEqual(await where(p), OPEN_AT('key-anthropic'), size + ': the gear');
        await closeSettings(p);
        // The site has no road to Claude, which the page asks for once: those answers are 404.
        assert.deepEqual(u.errors.filter(e => !LOAD.test(e) && !/status of 404/.test(e)), [], size);
      } finally { await u.close(); }
    }
  } finally { await bare.stop(); }
});

// The element with the focus as a stop of the walk with Tab through Settings: the X, the rail, the page or the foot.
const stop = (p = page) => p.evaluate(() => {
  const a = document.activeElement;
  if (!a || a === document.body) return 'none';
  return a.id === 'setClose' ? 'X' : a.closest('#setTabs') ? 'rail' : a.closest('#setBody') ? 'page' : a.closest('#settings .dlg-foot') ? 'foot' : 'elsewhere';
});
const focusedId = (p = page) => p.evaluate(() => document.activeElement && document.activeElement.id);
// The rail: how many pages and group headings it shows, whether it scrolls, and what of it is cut off.
const rail = (p = page) => p.evaluate(() => {
  const n = document.getElementById('setTabs'), r = n.getBoundingClientRect();
  const shown = [...n.querySelectorAll('.set-tab, .set-group')].filter(x => x.getClientRects().length > 0);
  const cut = shown.filter(x => { const b = x.getBoundingClientRect(); return b.top < r.top - 1 || b.bottom > r.bottom + 1; });
  return { tabs: shown.filter(x => x.classList.contains('set-tab')).length, groups: shown.filter(x => x.classList.contains('set-group')).length,
    scrolls: n.scrollHeight > n.clientHeight, cut: cut.map(x => x.id || x.textContent) };
});

test('the keyboard goes X, rail, page, foot; arrows move in the rail; Esc puts back a field, then closes; at 1280x860 the rail shows every page', async () => {
  await page.setViewportSize({ width: 1280, height: 860 });
  try {
    // The gear from the keyboard: General, with the focus on its button in the rail.
    await page.focus('#openSettings'); await page.keyboard.press('Enter');
    await focusOn('tab-general');
    // Tab: the X, the rail as one stop, the fields of the page, the foot.
    await page.keyboard.press('Shift+Tab');
    const walk = [await stop()];
    for (let i = 0; i < 30 && walk[walk.length - 1] !== 'foot'; i++) { await page.keyboard.press('Tab'); walk.push(await stop()); }
    assert.deepEqual(walk.filter((s, i) => s !== walk[i - 1]), ['X', 'rail', 'page', 'foot'], walk.join(' '));
    assert.equal(walk.filter(s => s === 'rail').length, 1, 'the rail is one stop');
    // The arrows, Home and End move through the rail, and around at its ends; Enter shows the page.
    const tabs = await page.$$eval('#setTabs .set-tab', b => b.filter(x => x.getClientRects().length > 0).map(x => x.id));
    await page.focus('#tab-general');
    const went = [];
    for (const k of ['ArrowDown', 'End', 'Home', 'ArrowUp']) { await page.keyboard.press(k); went.push(await focusedId()); }
    assert.deepEqual(went, [tabs[1], tabs.at(-1), tabs[0], tabs.at(-1)]);
    await page.keyboard.press('Home'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    await page.waitForFunction(id => !document.getElementById('sec-' + id.slice(4)).hidden, tabs[1]);
    assert.equal(await focusedId(), tabs[1]);
    // Esc in a text field puts back what it held; the next Esc closes Settings, and the gear has the focus again.
    await page.keyboard.press('Tab');
    assert.equal(await focusedId(), 'fName');
    const name = await page.inputValue('#fName');
    await page.keyboard.type('Zed'); await page.keyboard.press('Escape');
    assert.equal(await page.inputValue('#fName'), name);
    assert.equal(await page.evaluate(() => document.getElementById('settings').open), true);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.getElementById('settings').open);
    await focusOn('openSettings');
    // Beside every page, also one with an index of its sections, the rail shows its 17 pages and 4 headings and does
    // not scroll.
    for (const id of tabs) {
      await ui.sl(t => window.__sl.openSettingsTab(t), id.slice(4));
      assert.deepEqual(await rail(), { tabs: 17, groups: 4, scrolls: false, cut: [] }, id);
    }
    await closeSettings();
  } finally { await page.setViewportSize({ width: 1280, height: 900 }); }
});

// A fill may draw the headings of a page anew: new nodes with the same ids and words. The index, made once for those
// sections, then still takes you to the one that stands there, gives it the focus and marks its link.
test('the index still leads to a section, and marks it, after the page drew its headings anew', async () => {
  await page.setViewportSize({ width: 1280, height: 860 });
  try {
    await ui.sl(() => window.__sl.openSettingsTab('models'));
    await page.evaluate(() => document.querySelectorAll('#sec-models .set-section-title[id]').forEach(h => h.replaceWith(h.cloneNode(true))));
    await ui.sl(() => window.__sl.refreshPart('setMine'));
    const last = await page.$$eval('#sec-models .set-section-title[id]', h => h.filter(x => !x.closest('[hidden]')).at(-1).id);
    await page.locator('#settings .set-index a:visible').last().click();
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const at = await page.evaluate(() => ({ focus: document.activeElement.id, inPage: document.activeElement.isConnected,
      here: [...document.querySelectorAll('#settings .set-index a.is-here')].filter(a => a.getClientRects().length > 0).map(a => a.getAttribute('href')) }));
    assert.deepEqual(at, { focus: last, inPage: true, here: ['#' + last] });
  } finally { await page.evaluate(() => document.getElementById('settings').close()); }
});

test('the index of a long page stands on the page while the rail is full, and in the rail when it has room; it marks the section it took you to', async () => {
  await page.setViewportSize({ width: 1280, height: 860 });
  let roomy = null;
  try {
    await ui.sl(() => window.__sl.openSettingsTab('models'));
    // The headings of the sections in sight, as the index names them, and the index as it can be seen.
    const heads = await page.$$eval('#sec-models .set-section-title[id]', h => h.filter(x => !x.closest('[hidden]'))
      .map(x => [...x.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim()));
    const index = () => page.evaluate(() => {
      const texts = sel => [...document.querySelectorAll(sel)].filter(a => a.getClientRects().length > 0).map(a => a.textContent);
      const r = document.getElementById('setTabs');
      return { rail: texts('#setTabs .set-index a'), page: texts('#sec-models > .set-index a'), here: texts('#settings .set-index a.is-here'),
        railScrolls: r.scrollHeight > r.clientHeight };
    });
    const here = async () => { await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); return (await index()).here; };
    const scrollTo = top => page.evaluate(t => { const b = document.getElementById('setBody'); b.scrollTop = t === 'end' ? b.scrollHeight : t; }, top);
    assert.ok(heads.length >= 2, 'Models & keys has an index');
    // The rail is full: the index stands on the page, under its intro.
    assert.deepEqual(await index(), { rail: [], page: heads, here: [heads[0]], railScrolls: false });
    // A link takes the page to its section and marks it, also the last one, whose section is too short to reach the top.
    await page.locator('#sec-models > .set-index a').last().click();
    assert.deepEqual(await here(), [heads.at(-1)]);
    const shown = await page.evaluate(() => {
      const b = document.getElementById('setBody'), secs = [...document.querySelectorAll('#sec-models .set-section')].filter(s => !s.closest('[hidden]'));
      const top = secs.at(-1).getBoundingClientRect().top - b.getBoundingClientRect().top;
      return b.scrollTop >= b.scrollHeight - b.clientHeight - 2 || (top >= 0 && top <= 80);
    });
    assert.ok(shown, 'the last section is in view');
    // Scrolled to the top the first section is marked, scrolled to the end the last one.
    await scrollTo(0);
    assert.deepEqual(await here(), [heads[0]]);
    assert.ok(await page.evaluate(() => { const b = document.getElementById('setBody'); return b.scrollHeight - b.clientHeight > 100; }), 'the page scrolls');
    await scrollTo('end');
    assert.deepEqual(await here(), [heads.at(-1)]);
    // With room in the rail (its rows made a little lower here), the index stands in the rail right under its page, and
    // the arrow keys go through its links; Enter on one takes the page to its section.
    roomy = await page.addStyleTag({ content: '#setTabs .set-tab{min-height:26px}' });
    await page.evaluate(() => dispatchEvent(new Event('resize')));
    const inRail = await index();
    assert.deepEqual({ rail: inRail.rail, page: inRail.page, railScrolls: inRail.railScrolls }, { rail: heads, page: [], railScrolls: false });
    await scrollTo(0);
    await page.focus('#tab-models');
    const went = [], at = () => page.evaluate(() => { const a = document.activeElement; return a.closest('.set-index') ? a.textContent : a.id; });
    for (let i = 0; i <= heads.length; i++) { await page.keyboard.press('ArrowDown'); went.push(await at()); }
    assert.deepEqual(went, [...heads, 'tab-tools']);
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter');
    assert.deepEqual(await here(), [heads.at(-1)]);
    assert.ok(await page.evaluate(() => document.getElementById('setBody').scrollTop > 0), 'Enter took the page down');
    // The rail full again: the index goes back to the page.
    await roomy.evaluate(s => s.remove()); roomy = null;
    await page.evaluate(() => dispatchEvent(new Event('resize')));
    const back = await index();
    assert.deepEqual({ rail: back.rail, page: back.page, railScrolls: back.railScrolls }, { rail: [], page: heads, railScrolls: false });
    await closeSettings();
  } finally {
    if (roomy) await roomy.evaluate(s => s.remove());
    await page.setViewportSize({ width: 1280, height: 900 });
  }
});

test('a door to a part taller than the page shows the top of its section, with its first control focused and in view', async () => {
  // Forty things to remember make the memory box taller than the page, on a computer and on a phone.
  await ui.sl(() => {
    const S = window.__sl.S; window.memoryBefore = JSON.stringify(S.memory);
    S.memory.on = true;
    for (let i = 0; i < 40; i++) S.memory.items.push({ id: 'm-tall-' + i, text: 'Something to remember, number ' + (i + 1), at: Date.now() });
    window.__sl.saveSettings(); return window.__sl.sync.push();
  });
  const phone = await open(app, { viewport: { width: 390, height: 844 } });
  try {
    for (const p of [page, phone.page]) {
      await p.waitForFunction(() => window.__sl.S.memory.items.length >= 40);
      await p.evaluate(() => window.__sl.openSettingsAt('setMemory'));
      const at = await p.evaluate(() => {
        const body = document.getElementById('setBody').getBoundingClientRect(), box = document.getElementById('setMemory');
        // The heading of the section is in view under the sticky head of the page.
        const h3 = document.querySelector('#settings .set-sec:not([hidden]) > h3');
        const under = h3 && h3.getClientRects().length ? h3.getBoundingClientRect().bottom : body.top;
        const title = box.closest('.set-section').querySelector('.set-section-title').getBoundingClientRect();
        return { tall: box.offsetHeight > body.height, inBox: box.contains(document.activeElement), title: title.top >= under - 1 && title.bottom <= body.bottom };
      });
      const w = await where(p); delete w.focus;
      assert.deepEqual({ ...w, ...at }, { open: true, page: 'personal', marked: true, seen: true, tall: true, inBox: true, title: true },
        p === page ? 'computer' : 'phone');
      await closeSettings(p);
    }
    assert.deepEqual(phone.errors.filter(e => !LOAD.test(e)), []);
  } finally {
    await phone.close();
    await ui.sl(() => { window.__sl.S.memory = JSON.parse(window.memoryBefore); window.__sl.saveSettings(); return window.__sl.sync.push(); });
  }
});

test('a door to a part that is drawn again while the door waits (Usage & costs, Scheduled tasks) focuses a control of the last drawing', async () => {
  const inBox = box => page.evaluate(b => document.getElementById(b).contains(document.activeElement), box);
  const until = async (fn, ms = 10000) => { for (const end = Date.now() + ms; !fn() && Date.now() < end;) await sleep(50); };
  // Usage & costs is drawn with what this device knows, and again once the server's count has come in: here a second later.
  const SPEND = /\/api\/spend(\?|$)/;
  let spent = 0;
  const lateSpend = async r => { await sleep(1000); spent++; await r.fallback(); };
  await page.route(SPEND, lateSpend);
  try {
    await ui.sl(() => window.__sl.openCosts());
    await page.waitForFunction(() => document.getElementById('setUsage').contains(document.activeElement), null, { timeout: 10000 });
    await until(() => spent > 0); await sleep(300);
    const w = await where();
    assert.deepEqual({ count: spent > 0, page: w.page, inBox: await inBox('setUsage'), seen: w.seen }, { count: true, page: 'usage', inBox: true, seen: true });
  } finally { await page.unroute(SPEND, lateSpend); }
  await closeSettings();
  // Scheduled tasks: a second fill starts while the first one waits for the server, as when the settings of another
  // device arrive meanwhile. The door waits for both.
  const TASKS = /\/api\/tasks(\?|$)/;
  let listed = 0;
  const lateTasks = async r => { if (r.request().method() === 'GET') { await sleep(800); listed++; } await r.fallback(); };
  await page.route(TASKS, lateTasks);
  try {
    await page.evaluate(async () => { window.__sl.openTasks(); await new Promise(r => setTimeout(r, 200)); window.__sl.refreshPart('setTasks'); });
    await page.waitForFunction(() => document.getElementById('setTasks').contains(document.activeElement), null, { timeout: 10000 });
    await until(() => listed >= 2); await sleep(300);
    const w = await where();
    assert.deepEqual({ fills: listed >= 2, page: w.page, inBox: await inBox('setTasks'), seen: w.seen }, { fills: true, page: 'tasks', inBox: true, seen: true });
  } finally { await page.unroute(TASKS, lateTasks); }
  await closeSettings();
});

test('Shift+Tab up a long page never leaves the control with the focus under the sticky heading of the page, on a computer and at 200% zoom', async () => {
  // At 200% zoom a window of 1280x860 is 640x430 at twice the pixels, and gets the phone layout.
  const zoom = await open(app, { viewport: { width: 640, height: 430 }, context: { deviceScaleFactor: 2 } });
  await page.setViewportSize({ width: 1280, height: 860 });
  try {
    for (const u of [ui, zoom]) {
      await u.sl(() => window.__sl.openSettingsTab('models'));
      await u.page.focus('#setSave');
      // From Done up the page, stop by stop, until the focus leaves the page: the controls that the heading covers.
      const under = [];
      for (let i = 0, inPage = true; i < 80 && inPage; i++) {
        await u.page.keyboard.press('Shift+Tab');
        const at = await u.page.evaluate(() => {
          const a = document.activeElement, r = a.getBoundingClientRect(), h = document.querySelector('#sec-models > h3').getBoundingClientRect();
          return { inPage: document.getElementById('setBody').contains(a), name: a.id || a.textContent.trim().slice(0, 30), under: Math.min(r.bottom, h.bottom) - Math.max(r.top, h.top) };
        });
        inPage = at.inPage; if (inPage && at.under > 0) under.push(`${at.name} (${Math.round(at.under)}px)`);
      }
      assert.deepEqual(under, [], u === ui ? 'computer' : '200% zoom');
      await closeSettings(u.page);
    }
    assert.deepEqual(zoom.errors.filter(e => !LOAD.test(e)), []);
  } finally { await zoom.close(); await page.setViewportSize({ width: 1280, height: 900 }); }
});

test('Enter on a link of the index of a page gives the focus to the heading of that section, and Tab goes on in that section', async () => {
  await page.setViewportSize({ width: 1280, height: 860 });
  try {
    await ui.sl(() => window.__sl.openSettingsTab('models'));
    // The rail is full at this size: the index stands on the page under its intro, the first stops of Tab after the rail.
    await page.focus('#tab-models');
    for (let i = 0; i < 6 && await page.evaluate(() => document.activeElement.textContent) !== 'On this computer'; i++) await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.closest('.set-index') && document.activeElement.textContent), 'On this computer');
    await page.keyboard.press('Enter');
    // The element with the focus: its section, and whether it can be seen below the sticky heading of the page.
    const at = () => page.evaluate(() => {
      const a = document.activeElement, s = a.closest('.set-section'), r = a.getBoundingClientRect();
      const b = document.getElementById('setBody').getBoundingClientRect(), h = document.querySelector('#sec-models > h3').getBoundingClientRect();
      return { tag: a.tagName, section: s ? s.querySelector('.set-section-title').firstChild.textContent.trim() : null, seen: r.top >= h.bottom - 1 && r.bottom <= b.bottom + 1 };
    });
    assert.deepEqual(await at(), { tag: 'H4', section: 'On this computer', seen: true });
    await page.keyboard.press('Tab');
    assert.deepEqual({ ...await at(), tag: undefined }, { tag: undefined, section: 'On this computer', seen: true });
    await closeSettings();
  } finally { await page.setViewportSize({ width: 1280, height: 900 }); }
});

test('on a phone each row of the list of pages says what is on its page after its name, as the line under it does', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 } }), p = phone.page;
  try {
    await p.click('#openSide');
    await p.waitForFunction(() => document.getElementById('side').getBoundingClientRect().left >= -0.5);
    await p.click('#openSettings'); await p.waitForSelector('#settings.is-index');
    // What a screen reader gets for a row: its name and its description, from the accessibility tree of the browser.
    const cdp = await p.context().newCDPSession(p), { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const said = async id => {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#' + id });
      const [n] = (await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false })).nodes;
      return [n.name ? n.name.value : '', n.description ? n.description.value : ''];
    };
    const rows = await p.$$eval('#setTabs .set-tab', b => b.filter(x => x.getClientRects().length > 0)
      .map(x => [x.id, x.querySelector('.set-tab-name').textContent, x.querySelector('.set-tab-desc').textContent]));
    assert.ok(rows.length >= 16);
    for (const [id, name, line] of rows) assert.deepEqual(await said(id), [name, line], id);
    await closeSettings(p);
    assert.deepEqual(phone.errors.filter(e => !LOAD.test(e)), []);
  } finally { await phone.close(); }
});

test('on a touch screen the links of the index of a page are 40px high, as the other touch targets of Settings', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } }), p = phone.page;
  try {
    await phone.sl(() => window.__sl.openSettingsTab('models'));
    const links = await p.$$eval('#settings .set-index a', l => l.filter(a => a.getClientRects().length > 0).map(a => [a.textContent, Math.round(a.getBoundingClientRect().height)]));
    assert.ok(links.length >= 2, 'Models & keys has an index');
    assert.deepEqual(links.filter(([, h]) => h < 40), []);
    await closeSettings(p);
  } finally { await phone.close(); }
});

test('on a touch screen the folds of every page are 40px high, as the other touch targets of Settings', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { hasTouch: true, isMobile: true } }), p = phone.page;
  try {
    // Each page in turn, as the list of pages names them; a fold that is out of sight (in a part that is closed) is left out.
    await phone.sl(() => window.__sl.openSettingsTab('general'));
    const tabs = await p.$$eval('#setTabs .set-tab', l => l.map(b => b.id.replace(/^tab-/, '')));
    const folds = [];
    for (const tab of tabs) {
      await phone.sl(t => window.__sl.openSettingsTab(t), tab);
      folds.push(...await p.$$eval('#settings .set-more > summary', (l, t) => l.filter(s => s.getClientRects().length > 0).map(s => [t, s.textContent, Math.round(s.getBoundingClientRect().height)]), tab));
    }
    // Voice, Models & keys, Security and Account have one at least (the Computer has its own test: computer-page.test.js).
    assert.deepEqual(['voice', 'models', 'security', 'account'].filter(t => !folds.some(([at]) => at === t)), []);
    assert.deepEqual(folds.filter(([, , h]) => h < 40), []);
    await closeSettings(p);
  } finally { await phone.close(); }
});

// The name of a page in the head of Settings fits on a 360 px phone, and on a 320 px one, beside Back and Close: the
// longest, Prompts & commands, too.
for (const width of [360, 320]) {
  test(`on a ${width} px phone the name of every Settings page fits in its head, Prompts & commands too`, async () => {
    const phone = await open(app, { viewport: { width, height: 640 }, context: { hasTouch: true, isMobile: true } }), p = phone.page;
    try {
      const cut = [];
      for (const tab of ['prompts', 'general', 'models', 'usage', 'security', 'personal', 'computer', 'vault', 'storage', 'tools', 'modes', 'voice', 'look', 'data', 'account']) {
        await phone.sl(t => window.__sl.openSettingsTab(t), tab);
        const [name, sw, cw] = await p.evaluate(() => { const h = document.getElementById('setTitle'); return [h.textContent, h.scrollWidth, h.clientWidth]; });
        assert.ok(cw > 0, `the name of ${tab} is not shown`);
        if (sw > cw) cut.push([name, sw, cw]);
      }
      assert.deepEqual(cut, []);
      await closeSettings(p);
    } finally { await phone.close(); }
  });
}

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !LOAD.test(e)), []); });
