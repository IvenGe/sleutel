'use strict';
// The ways into Settings at one of its parts (ui/settings-pages.js openSettingsAt, ui/settings.js openKeyFor): a button
// that names a setting opens Settings on the page that holds it, once that page is filled, with the focus on the field
// and the field marked for a moment. With a Sleutel of its own (see lib.js):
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
  await item('ChatGPT').click();
  await focusOn('key-openai'); assert.deepEqual(await where(), OPEN_AT('key-openai'), 'Multi-agent › ChatGPT');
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
  // An added AI that is gone: its row is not there, so its section (Add a service) is shown and its first field focused.
  await ui.sl(() => window.__sl.openSettingsAt('key-gone-service'));
  const sec = await page.evaluate(() => {
    const a = document.activeElement, s = a && a.closest('.set-section');
    return { title: s && s.querySelector('.set-section-title').textContent, marked: !!s && s.classList.contains('is-flash'), focus: a && a.id };
  });
  assert.deepEqual(sec, { title: 'Add a service', marked: true, focus: 'key-anthropic' });
  assert.equal((await where()).page, 'models');
  await closeSettings();
  // The import of passwords is not drawn yet and its section is left out: the page opens at its top, with the focus on
  // its button in the rail.
  await page.evaluate(() => { document.getElementById('setBody').scrollTop = 0; });
  await ui.sl(() => window.__sl.openSettingsAt('vaultImport'));
  const top = await where(); delete top.seen;            // the rail is beside the page: whether it is "in view" says nothing here
  assert.deepEqual(top, { open: true, page: 'vault', focus: 'tab-vault', marked: false });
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
  // Through the editor: Edit, a new name, Save environment.
  if (app.sandbox) {
    const row = page.locator('#setSandbox .pn-row').filter({ hasText: 'Garden project' });
    await row.locator('button', { hasText: 'Edit' }).click(); await page.waitForSelector('#editor[open]');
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
  assert.ok(!/last:/.test(await task.innerText()), 'not run yet');
  await task.locator('button', { hasText: 'Run now' }).click();
  await page.waitForFunction(() => { const r = [...document.querySelectorAll('#setTasks .pn-row')].find(x => /Water the roses/.test(x.textContent)); return !!r && /last: done/.test(r.textContent) && /Run now/.test(r.textContent); }, null, { timeout: 30000 });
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

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !LOAD.test(e)), []); });
