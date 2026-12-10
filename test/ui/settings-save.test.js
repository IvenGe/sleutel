'use strict';
// Settings saves every change the moment it is made (ui/settings-save.js), and the foot of the dialog says what was
// saved, with Undo; a key that was typed is saved by checking it. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/settings-save.test.js
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page, other;
before(async () => { app = await stack(); ui = await open(app); page = ui.page; });
after(async () => { if (other) await other.close(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// What a device keeps in its browser storage: the settings of the signed-in account, as core/storage.js names them.
const stored = (u = ui) => u.page.evaluate(() => {
  const acct = localStorage.getItem('sleutel.account'), key = acct ? `sleutel.u.${acct}.settings.v1` : 'sleutel.settings.v1';
  return JSON.parse(localStorage.getItem(key));
});
// The settings the server keeps for this account (a then: the stack to ask).
const serverSettings = (a = app) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: a.apiPort, path: '/api/sync?since=0' }, r => {
    let s = ''; r.on('data', d => { s += d; });
    r.on('end', () => { try { const j = JSON.parse(s); resolve(j.settings ? j.settings.data : null); } catch (e) { reject(e); } });
  }).on('error', reject);
});
async function until(what, fn, ms = 30000) {
  for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited for ' + what); await sleep(150); }
}
// Device u fetches the news from the server until fn holds in its page.
async function pullUntil(u, fn, arg, ms = 30000) {
  for (const end = Date.now() + ms; ;) {
    await u.sl(() => window.__sl.sync.pull());
    try { await u.page.waitForFunction(fn, arg, { timeout: 2000, polling: 100 }); return; } catch (e) { if (Date.now() > end) throw e; }
  }
}
// The second device of the same person, opened once.
async function second() { if (!other) other = await open(app); return other; }
// The foot of Settings: its note and the buttons it shows.
const foot = (p = page) => p.evaluate(() => ({ note: document.getElementById('setFootNote').textContent,
  acts: [...document.querySelectorAll('#settings .dlg-foot button')].filter(b => !b.hidden && b.getClientRects().length > 0).map(b => b.textContent) }));
const RULE = { note: 'Changes are saved as you make them.', acts: ['Done'] };
const openPage = (id, u = ui) => u.sl(t => window.__sl.openSettingsTab(t), id);
async function closeSettings(u = ui) {
  await u.page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  await u.page.waitForFunction(() => !document.getElementById('settings').open);
}
// Each test starts with Settings closed and no typed key left from the test before.
beforeEach(async () => {
  for (const u of [ui, other].filter(Boolean)) {
    await u.page.evaluate(() => { const c = document.getElementById('confirm'); if (c.open) document.getElementById('cfNo').click(); });
    await closeSettings(u);
  }
});
// The element that has the focus, by its id or, without one, its name.
const focused = (p = page) => p.evaluate(() => { const a = document.activeElement; return a ? a.id || a.getAttribute('aria-label') || a.tagName : null; });
const LOAD = /^Failed to load resource: (net::ERR_CONNECTION_REFUSED|net::ERR_FAILED|the server responded with a status of 40[01] )/;


test('when browser storage is full the settings are not kept and saving says so; without encryption passwords are never stored', async () => {
  // In one go, so that no sync with the server comes in between.
  const r = await page.evaluate(() => {
    // The settings of the signed-in account, as core/storage.js names them.
    const sl = window.__sl, S = sl.S, set = Storage.prototype.setItem, acct = localStorage.getItem('sleutel.account');
    const key = acct ? `sleutel.u.${acct}.settings.v1` : 'sleutel.settings.v1';
    const name = () => JSON.parse(localStorage.getItem(key)).name, was = S.name, out = {};
    Storage.prototype.setItem = function (k, v) { if (/settings\.v1$/.test(k)) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); };
    try { S.name = 'Ada while full'; out.full = sl.saveSettings(); out.oldNameStays = name() === was; } finally { Storage.prototype.setItem = set; }
    out.room = sl.saveSettings(); out.roomName = name();
    // The vault of a later package keeps its passwords in the settings; without encryption they never reach storage.
    S.passwords = [{ id: 'p1', name: 'Made-up site', password: 'not-a-real-one' }]; sl.saveSettings();
    out.storedPasswords = 'passwords' in JSON.parse(localStorage.getItem(key)); out.heldPasswords = S.passwords.length;
    delete S.passwords; S.name = was; sl.saveSettings();
    return out;
  });
  assert.deepEqual(r, { full: false, oldNameStays: true, room: true, roomName: 'Ada while full', storedPasswords: false, heldPasswords: 1 });
});

test('closing Settings gives the focus back to what opened it, or to the message box when that is gone', async () => {
  await page.click('#openSettings'); await page.waitForSelector('#settings[open]');
  await page.click('#setClose'); await page.waitForFunction(() => !document.querySelector('#settings').open);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'openSettings');
  // Opened from a line of the + menu: the line goes with its menu, and the focus goes back to the button of that menu.
  await page.click('#attach'); await page.waitForSelector('.menu');
  await page.locator('.menu button', { hasText: 'Settings' }).click(); await page.waitForSelector('#settings[open]');
  await page.click('#setClose'); await page.waitForFunction(() => !document.querySelector('#settings').open);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'attach');
  // Opened from a button that is gone by the time Settings closes: the message box gets the focus.
  await page.evaluate(async () => {
    const b = document.createElement('button'); b.textContent = 'Open settings'; document.body.appendChild(b); b.focus();
    await window.__sl.openKeyFor('openai');
    b.remove();
  });
  await page.click('#setClose'); await page.waitForFunction(() => !document.querySelector('#settings').open);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'input');
  assert.equal(await focused(), 'input');
});

test('on a phone, Settings opened from the gear gives the focus back to Show sidebar, in sight, not to the gear in the closed sidebar', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 } }), p = phone.page;
  try {
    for (const how of ['#setSave', '#setClose', 'Escape']) {
      // The gear is at the foot of the sidebar, which a phone keeps closed until it is shown, and closes when Settings opens.
      await p.click('#openSide'); await p.waitForFunction(() => document.getElementById('side').getBoundingClientRect().left >= -0.5);
      await p.click('#openSettings'); await p.waitForSelector('#settings[open]');
      if (how === 'Escape') await p.keyboard.press('Escape'); else await p.click(how);
      await p.waitForFunction(() => !document.getElementById('settings').open);
      // The browser itself gives the focus back to the gear as the dialog closes; the page moves it on when the close
      // event comes, a moment later.
      await p.waitForFunction(() => document.activeElement && document.activeElement.id === 'openSide', null, { timeout: 2000 }).catch(() => {});
      const at = await p.evaluate(() => {
        const a = document.activeElement, r = a.getBoundingClientRect();
        return { focus: a.id || a.tagName, inSight: r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight };
      });
      assert.deepEqual(at, { focus: 'openSide', inSight: true }, how);
    }
    assert.deepEqual(phone.errors.filter(e => !LOAD.test(e)), []);
  } finally { await phone.close(); }
});

test('a switch saves the moment it changes, and the foot says what was saved, with Undo', async () => {
  await openPage('general');
  assert.deepEqual(await foot(), RULE);
  const was = await page.isChecked('#fFiles');
  await page.click('#fFiles');
  assert.deepEqual(await foot(), { note: 'Saved: Ask models to name the files they write', acts: ['Undo', 'Done'] });
  assert.equal((await stored()).fileHint, !was, 'kept in this browser at once');
  await page.click('#setUndo');
  assert.deepEqual(await foot(), RULE);
  assert.equal((await stored()).fileHint, was);
  assert.equal(await page.isChecked('#fFiles'), was);
});

test('a text field saves 400 ms after typing stops, on blur, on Enter and on close; Esc puts back the saved value', async () => {
  await openPage('personal');
  const name = () => page.evaluate(() => window.__sl.S.name);
  // Typing: not saved at once, but once the typing stops for 400 ms, while the field keeps the focus.
  await page.focus('#fName');
  const atOnce = await page.evaluate(() => { const f = document.getElementById('fName'); f.value = 'Ada'; f.dispatchEvent(new Event('input', { bubbles: true })); return window.__sl.S.name; });
  assert.notEqual(atOnce, 'Ada');
  const t0 = Date.now();
  await page.waitForFunction(() => window.__sl.S.name === 'Ada', null, { timeout: 5000, polling: 20 });
  assert.ok(Date.now() - t0 >= 300, `saved after ${Date.now() - t0} ms, not once the typing had stopped`);
  assert.equal((await stored()).name, 'Ada');
  assert.equal(await focused(), 'fName');
  assert.deepEqual(await foot(), { note: 'Saved: Your name', acts: ['Undo', 'Done'] });
  // Blur, Enter and closing save at once.
  const now = (how, text) => page.evaluate(([h, t]) => {
    const f = document.getElementById('fName'); f.focus(); f.value = t; f.dispatchEvent(new Event('input', { bubbles: true }));
    if (h === 'blur') f.blur();
    if (h === 'enter') f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    if (h === 'close') document.getElementById('setSave').click();
    return window.__sl.S.name;
  }, [how, text]);
  assert.equal(await now('blur', 'Ada Lovelace'), 'Ada Lovelace');
  assert.equal(await now('enter', 'Ada L.'), 'Ada L.');
  assert.equal(await now('close', 'Ada Byron'), 'Ada Byron');
  assert.equal(await page.evaluate(() => document.getElementById('settings').open), false);
  assert.equal((await stored()).name, 'Ada Byron');
  // Esc in a field with typing not saved yet puts back the saved value and leaves Settings open; a second Esc closes.
  await openPage('personal');
  await page.click('#fName'); await page.keyboard.press('End'); await page.keyboard.type(' Jr');
  await page.keyboard.press('Escape');
  assert.equal(await page.inputValue('#fName'), 'Ada Byron');
  assert.equal(await page.evaluate(() => document.getElementById('settings').open), true);
  await sleep(600);
  assert.equal(await name(), 'Ada Byron');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('settings').open);
  await page.evaluate(() => { window.__sl.S.name = ''; window.__sl.saveSettings(); });
});

test('Longest Claude reply is clamped and shows the clamped value', async () => {
  await openPage('general');
  const was = await page.evaluate(() => window.__sl.S.maxTokens);
  await page.fill('#fMax', '999999'); await page.press('#fMax', 'Enter');
  assert.equal(await page.inputValue('#fMax'), '64000');
  assert.equal((await stored()).maxTokens, 64000);
  assert.deepEqual(await foot(), { note: 'Saved: Longest Claude reply', acts: ['Undo', 'Done'] });
  await page.fill('#fMax', '12'); await page.press('#fMax', 'Tab');
  assert.equal(await page.inputValue('#fMax'), '256');
  assert.equal((await stored()).maxTokens, 256);
  await page.fill('#fMax', String(was)); await page.press('#fMax', 'Enter');
  assert.equal((await stored()).maxTokens, was);
});

test('Undo puts back the value this device set, and is dropped when another device\'s settings arrive', async () => {
  const b = await second();
  await openPage('general');
  const was = await page.isChecked('#fTitles');
  await page.click('#fTitles');
  await page.click('#setUndo');
  assert.equal(await page.isChecked('#fTitles'), was, 'Undo puts back what this device set');
  assert.equal((await stored()).autoTitle, was);
  await page.click('#fTitles');
  assert.deepEqual(await foot(), { note: 'Saved: Name chats automatically', acts: ['Undo', 'Done'] });
  // The other device changes the instructions; this one receives them while Settings is open: Undo is no longer offered.
  await ui.sl(() => window.__sl.sync.push());
  await pullUntil(b, w => window.__sl.S.autoTitle === w, !was);
  await b.sl(() => { window.__sl.S.system = 'From the other device.'; window.__sl.saveSettings(); return window.__sl.sync.push(); });
  await until('the instructions of B on the server', async () => { const s = await serverSettings(); return !!s && s.system === 'From the other device.'; });
  await pullUntil(ui, () => window.__sl.S.system === 'From the other device.');
  await page.waitForFunction(() => document.getElementById('setUndo').hidden);
  assert.deepEqual(await foot(), RULE);
  assert.equal(await page.isChecked('#fTitles'), !was, 'what this device set stays');
  await page.click('#fTitles');
  await ui.sl(() => { window.__sl.S.system = ''; window.__sl.saveSettings(); return window.__sl.sync.push(); });
});

test('Undo stays when the pull after the push brings back this device\'s own settings', async () => {
  await openPage('general');
  const was = await page.isChecked('#fTitles');
  await page.click('#fTitles');
  await ui.sl(() => window.__sl.sync.push());
  // The pull of the next half minute, at once: the server answers with the settings this device just sent.
  const answer = page.waitForResponse(r => /\/api\/sync\?since=/.test(r.url()));
  await ui.sl(() => window.__sl.sync.pull());
  assert.ok((await (await answer).json()).settings, 'the server sent the settings back');
  assert.deepEqual(await foot(), { note: 'Saved: Name chats automatically', acts: ['Undo', 'Done'] });
  await page.click('#setUndo');
  assert.equal(await page.isChecked('#fTitles'), was);
  assert.equal((await stored()).autoTitle, was);
});

test('when browser storage is full, the foot says Not saved and offers Storage', async () => {
  await openPage('general');
  await page.evaluate(() => {
    const set = Storage.prototype.setItem; window.realSetItem = set;
    Storage.prototype.setItem = function (k, v) { if (/settings\.v1$/.test(k)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); return set.call(this, k, v); };
  });
  try {
    await page.click('#fTitles');
    assert.deepEqual(await foot(), { note: 'Not saved: browser storage is full.', acts: ['Storage', 'Done'] });
    await page.click('#setStorageBtn');
    await page.waitForFunction(() => document.querySelector('#setTabs .set-tab.is-on').id === 'tab-storage');
  } finally { await page.evaluate(() => { Storage.prototype.setItem = window.realSetItem; }); }
  await openPage('general');
  await page.click('#fTitles');
  assert.deepEqual(await foot(), { note: 'Saved: Name chats automatically', acts: ['Undo', 'Done'] });
});

test('a key saved while browser storage is full says Not saved, and the next key that the browser keeps ends that note', async () => {
  await openPage('models');
  await page.evaluate(() => {
    const set = Storage.prototype.setItem; window.realSetItem = set;
    Storage.prototype.setItem = function (k, v) { if (/settings\.v1$/.test(k)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); return set.call(this, k, v); };
  });
  try {
    await page.fill('#key-openai', 'sk-test-openai'); await page.click('#setSaveKey');
    assert.deepEqual(await foot(), { note: 'Not saved: browser storage is full.', acts: ['Storage', 'Done'] });
  } finally { await page.evaluate(() => { Storage.prototype.setItem = window.realSetItem; }); }
  // Storage has room again: the next key is kept, and the foot says the rule again.
  await page.fill('#key-deepseek', 'sk-test-deepseek'); await page.click('#check-deepseek');
  await page.waitForFunction(() => /^Key works and is saved\./.test(document.getElementById('status-deepseek').textContent), null, { timeout: 15000 });
  assert.equal((await stored()).keys.deepseek, 'sk-test-deepseek');
  assert.deepEqual(await foot(), RULE);
  // A key typed after that gets Discard and Save key in the foot again.
  await page.fill('#key-deepseek', 'sk-test-deepseek-2');
  assert.deepEqual(await foot(), { note: 'Unsaved: DeepSeek key', acts: ['Discard', 'Save key', 'Done'] });
  await page.click('#setDiscard');
  await page.evaluate(() => { const S = window.__sl.S; delete S.keys.openai; delete S.keys.deepseek; delete S.models.deepseek; window.__sl.saveSettings(); });
});

test('a typed key that is not saved: a dot on its page, Discard and Save key in the foot, and X asks Discard or Keep editing (Esc keeps editing)', async () => {
  await openPage('models');
  await page.fill('#key-openai', 'sk-test-openai');
  const state = () => page.evaluate(() => ({ dot: document.getElementById('tab-models').classList.contains('has-unsaved'), value: document.getElementById('key-openai').value }));
  assert.deepEqual(await state(), { dot: true, value: 'sk-test-openai' });
  assert.deepEqual(await foot(), { note: 'Unsaved: OpenAI key', acts: ['Discard', 'Save key', 'Done'] });
  // X asks; Esc is Keep editing: the key stays typed and gets the focus.
  await page.click('#setClose'); await page.waitForSelector('#confirm[open]');
  const ask = await page.evaluate(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent,
    yes: document.getElementById('cfYes').textContent, no: document.getElementById('cfNo').textContent }));
  assert.deepEqual(ask, { title: 'Discard the OpenAI key you typed?', text: 'It is not saved yet. To keep it, choose Keep editing, then Check key or Save key.', yes: 'Discard', no: 'Keep editing' });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('confirm').open);
  assert.equal(await page.evaluate(() => document.getElementById('settings').open), true);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'key-openai');
  assert.deepEqual(await state(), { dot: true, value: 'sk-test-openai' });
  // Discard in the foot puts back the saved key (none).
  await page.click('#setDiscard');
  assert.deepEqual(await state(), { dot: false, value: '' });
  assert.deepEqual(await foot(), RULE);
  // Save key keeps it without a check.
  await page.fill('#key-openai', 'sk-test-openai'); await page.click('#setSaveKey');
  assert.equal((await stored()).keys.openai, 'sk-test-openai');
  await page.waitForFunction(() => /^Key saved/.test(document.getElementById('status-openai').textContent));      // once the rows drawn anew are on the page
  assert.equal(await page.textContent('#status-openai'), 'Key saved without a check.');
  assert.deepEqual(await state(), { dot: false, value: 'sk-test-openai' });
  // X with a typed key, then Discard: Settings closes and the typed key is gone.
  await page.fill('#key-openai', 'sk-test-other'); await page.click('#setClose'); await page.waitForSelector('#confirm[open]');
  await page.click('#cfYes');
  await page.waitForFunction(() => !document.getElementById('settings').open);
  await openPage('models');
  assert.deepEqual(await state(), { dot: false, value: 'sk-test-openai' });
  await page.evaluate(() => { delete window.__sl.S.keys.openai; window.__sl.saveSettings(); });
});

test('Keep editing goes back to a key typed on another page: its page is shown and the key has the focus, on a computer and on a phone', async () => {
  // The phone has a Sleutel of its own: a new device of this account would sync it while the tests change it.
  const app2 = await stack(), phone = await open(app2, { viewport: { width: 390, height: 844 } });
  try {
    for (const [u, close] of [[ui, 'Escape'], [phone, 'X']]) {
      const p = u.page;
      await openPage('models', u);
      await p.fill('#key-openai', 'sk-test-typed');
      // On to General: on a phone through the list of pages. Then Esc or X asks, and Keep editing is chosen.
      if (await p.isVisible('#setBack')) await p.click('#setBack');
      await p.click('#tab-general'); await p.waitForFunction(() => !document.getElementById('sec-general').hidden);
      if (close === 'Escape') await p.keyboard.press('Escape'); else await p.click('#setClose');
      await p.waitForSelector('#confirm[open]'); await p.click('#cfNo');
      await p.waitForFunction(() => document.activeElement && document.activeElement.id === 'key-openai', null, { timeout: 5000 });
      assert.equal(await p.evaluate(() => document.getElementById('sec-models').hidden), false, 'the page of the key is shown');
      await p.keyboard.type('X');
      assert.equal(await p.inputValue('#key-openai'), 'sk-test-typedX');
      await p.click('#setDiscard');
      assert.deepEqual(await foot(p), RULE);
    }
    assert.deepEqual(phone.errors.filter(e => !LOAD.test(e)), []);
  } finally { await phone.close(); await app2.stop(); }
});

test('a key typed while the key before it is being checked is not saved: its line says it changed, and it stays marked as not saved', async () => {
  // The model list of OpenAI comes a second and a half late, so that there is time to type another key meanwhile.
  const MODELS = /^https:\/\/api\.openai\.com\/v1\/models/, late = async r => { await sleep(1500); await r.fallback(); };
  await page.route(MODELS, late);
  try {
    await openPage('models');
    await page.fill('#key-openai', 'sk-test-openai'); await page.click('#check-openai');
    await page.waitForFunction(() => document.getElementById('status-openai').textContent === 'Checking…');
    await page.fill('#key-openai', 'sk-test-second');
    await page.waitForFunction(() => document.getElementById('status-openai').textContent !== 'Checking…', null, { timeout: 15000 });
    const now = () => page.evaluate(() => ({ field: document.getElementById('key-openai').value, key: window.__sl.S.keys.openai || null,
      dot: document.getElementById('tab-models').classList.contains('has-unsaved'), status: document.getElementById('status-openai').textContent }));
    assert.deepEqual(await now(), { field: 'sk-test-second', key: null, dot: true, status: 'The key changed since you checked it. Check it again.' });
    assert.equal((await stored()).keys.openai, undefined, 'neither key is kept in this browser');
    assert.deepEqual(await foot(), { note: 'Unsaved: OpenAI key', acts: ['Discard', 'Save key', 'Done'] });
    // Done asks, as for any key that is not saved; Keep editing stays.
    await page.click('#setSave'); await page.waitForSelector('#confirm[open]');
    assert.equal(await page.textContent('#cfTitle'), 'Discard the OpenAI key you typed?');
    await page.click('#cfNo'); await page.waitForFunction(() => !document.getElementById('confirm').open);
    // Checked again, the key in the field is saved.
    await page.click('#check-openai');
    await page.waitForFunction(() => /^Key works and is saved\./.test(document.getElementById('status-openai').textContent), null, { timeout: 15000 });
    assert.deepEqual({ ...await now(), status: undefined }, { field: 'sk-test-second', key: 'sk-test-second', dot: false, status: undefined });
    assert.equal((await stored()).keys.openai, 'sk-test-second');
    assert.deepEqual(await foot(), RULE);
  } finally {
    await page.unroute(MODELS, late);
    await page.evaluate(() => { delete window.__sl.S.keys.openai; delete window.__sl.S.models.openai; window.__sl.saveSettings(); });
  }
});

test('an address of the local model typed while the address before it is being checked is not saved either', async () => {
  const LIST = /\/local\/v1\/models/, late = async r => { await sleep(1500); await r.fallback(); };
  await page.route(LIST, late);
  try {
    await openPage('models');
    const was = await page.evaluate(() => window.__sl.S.localUrl || '');
    await page.fill('#fLocal', app.url + 'local/v1'); await page.click('#check-local');
    await page.waitForFunction(() => document.getElementById('status-local').textContent === 'Connecting…');
    await page.fill('#fLocal', 'http://127.0.0.1:9/v1');
    await page.waitForFunction(() => document.getElementById('status-local').textContent !== 'Connecting…', null, { timeout: 15000 });
    assert.equal(await page.textContent('#status-local'), 'The address changed since you checked it. Check it again.');
    const saved = await page.evaluate(() => window.__sl.S.localUrl || '');
    assert.deepEqual({ field: await page.inputValue('#fLocal'), saved }, { field: 'http://127.0.0.1:9/v1', saved: was });
    assert.deepEqual(await foot(), { note: 'Unsaved: Local model address', acts: ['Discard', 'Save key', 'Done'] });
    // Discard puts back the saved address.
    await page.click('#setDiscard');
    assert.deepEqual({ field: await page.inputValue('#fLocal'), status: await page.textContent('#status-local') }, { field: was, status: '' });
    assert.deepEqual(await foot(), RULE);
  } finally { await page.unroute(LIST, late); }
});

test('Undo gives the focus to the field it changed, or to Done when that field is on a page that is no longer shown', async () => {
  await openPage('general');
  const was = await page.isChecked('#fTitles');
  await page.click('#fTitles'); await page.click('#setUndo');
  assert.deepEqual({ on: await page.isChecked('#fTitles'), focus: await focused() }, { on: was, focus: 'fTitles' });
  // Changed on General, undone on Personalization.
  await page.click('#fTitles'); await page.click('#tab-personal');
  assert.deepEqual(await foot(), { note: 'Saved: Name chats automatically', acts: ['Undo', 'Done'] });
  await page.click('#setUndo');
  assert.deepEqual({ on: await page.evaluate(() => window.__sl.S.autoTitle), focus: await focused() }, { on: was, focus: 'setSave' });
  assert.equal((await stored()).autoTitle, was);
});

test('a close from code never asks, keeps the typed key in its field and says Key not saved', async () => {
  await openPage('models');
  await page.fill('#key-deepseek', 'sk-test-deepseek');
  await page.evaluate(() => document.getElementById('settings').close());          // as Lock now or a way elsewhere does
  await page.waitForFunction(() => document.getElementById('toast').classList.contains('is-on') && document.getElementById('toast').textContent === 'Key not saved');
  assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false);
  await openPage('models');
  assert.equal(await page.inputValue('#key-deepseek'), 'sk-test-deepseek');
  assert.deepEqual(await foot(), { note: 'Unsaved: DeepSeek key', acts: ['Discard', 'Save key', 'Done'] });
  assert.equal(await page.evaluate(() => document.getElementById('tab-models').classList.contains('has-unsaved')), true);
  await page.click('#setDiscard');
  assert.equal(await page.inputValue('#key-deepseek'), '');
});

test('Lock now leaves no key in the page: the saved key and the typed ones leave their fields, and the saved one is back once unlocked', async () => {
  // A Sleutel of its own, as the encryption is for the whole account.
  const app2 = await stack(), u = await open(app2), p = u.page;
  const PASS = 'correct horse battery staple', KEYS = ['sk-test-openai', 'sk-test-deepseek', 'AIza-test-key'];
  const inPage = () => p.evaluate(keys => [...document.querySelectorAll('input, textarea')].filter(f => keys.some(k => f.value.includes(k))).map(f => f.id), KEYS);
  try {
    // An OpenAI key saved, encryption on, then a DeepSeek key and a Gemini key (on its card) typed and not saved.
    await openPage('models', u);
    await p.fill('#key-openai', 'sk-test-openai'); await p.click('#setSaveKey');
    await openPage('security', u);
    await p.click('#lockRow button.btn-primary');
    await p.fill('#ed-p1', PASS); await p.fill('#ed-p2', PASS); await p.click('#edSave');
    await p.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
    await openPage('models', u);
    await p.fill('#key-deepseek', 'sk-test-deepseek'); await p.fill('#key-gemini', 'AIza-test-key');
    // Lock now: it says the typed key was not saved, and no field holds a key.
    await openPage('security', u);
    await p.click('#lockRow button:has-text("Lock now")');
    await p.waitForSelector('#unlock[open]');
    await p.waitForFunction(() => document.getElementById('toast').textContent === 'Key not saved');
    assert.deepEqual({ fields: await inPage(), keys: await u.sl(() => window.__sl.S.keys) }, { fields: [], keys: {} });
    // Unlocked, Models & keys shows the saved key again; the typed ones are gone.
    await p.fill('#ulPass', PASS); await p.click('#ulGo');
    await p.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 15000 });
    await openPage('models', u);
    const shown = await p.evaluate(() => Object.fromEntries(['openai', 'deepseek', 'gemini'].map(k => [k, document.getElementById('key-' + k).value])));
    assert.deepEqual(shown, { openai: 'sk-test-openai', deepseek: '', gemini: '' });
    assert.deepEqual(await foot(p), RULE);
    assert.deepEqual(u.errors.filter(e => !LOAD.test(e)), []);
  } finally { await u.close(); await app2.stop(); }
});

test('what another device changed survives: B changes the theme while A has Settings open, A receives it, then changes its name, and both changes are kept', async () => {
  const b = await second();
  await ui.sl(() => window.__sl.sync.push());                      // B starts from what A has
  await pullUntil(b, () => true);
  const theme = await page.evaluate(() => window.__sl.S.theme), next = theme === 'light' ? 'dark' : 'light';
  // A has Settings open, with the focus in the instructions, without typing.
  await openPage('personal'); await page.click('#fSystem');
  // B changes the theme, the instructions and a key.
  await b.sl(t => { const S = window.__sl.S; S.theme = t; S.system = 'Answer in Dutch.'; S.keys.gemini = 'AIza-test-key'; window.__sl.saveSettings(); return window.__sl.sync.push(); }, next);
  await until('the changes of B on the server', async () => { const s = await serverSettings(); return !!s && s.theme === next && s.system === 'Answer in Dutch.' && s.keys && s.keys.gemini === 'AIza-test-key'; });
  // A receives them, then types its name, and presses Done.
  await pullUntil(ui, t => document.documentElement.dataset.theme === t, next);
  await page.click('#fName'); await page.fill('#fName', 'Ada'); await page.click('#setSave');
  await page.waitForFunction(() => !document.getElementById('settings').open);
  await ui.sl(() => window.__sl.sync.push());
  const want = s => !!s && s.name === 'Ada' && s.theme === next && s.system === 'Answer in Dutch.' && !!s.keys && s.keys.gemini === 'AIza-test-key';
  await until('all four on the server', async () => want(await serverSettings()));
  assert.ok(want(await stored()), 'in the browser of A');
  await pullUntil(b, () => window.__sl.S.name === 'Ada');
  assert.ok(want(await stored(b)), 'in the browser of B');
  assert.equal(await page.inputValue('#fSystem'), 'Answer in Dutch.');
  // Back as it was, for the tests after this one.
  await ui.sl(t => { const S = window.__sl.S; S.theme = t; S.system = ''; S.name = ''; delete S.keys.gemini; window.__sl.saveSettings(); return window.__sl.sync.push(); }, theme);
  await pullUntil(b, t => window.__sl.S.theme === t && !window.__sl.S.keys.gemini, theme);
});

test('Settings has no Save and no Cancel: Done closes and gives the focus back to what opened it', async () => {
  await page.click('#openSettings'); await page.waitForSelector('#settings[open]');
  const buttons = await page.evaluate(() => ({ cancel: !!document.getElementById('setCancel'),
    foot: [...document.querySelectorAll('#settings .dlg-foot button')].filter(b => b.getClientRects().length > 0).map(b => b.textContent) }));
  assert.deepEqual(buttons, { cancel: false, foot: ['Done'] });
  await page.click('#setSave');
  await page.waitForFunction(() => !document.getElementById('settings').open);
  assert.equal(await focused(), 'openSettings');
});

test('settings kept before this version still work: keys, the local address, connectors, memory and the lock', async () => {
  // A Sleutel of its own, as the encryption is for the whole account.
  const app2 = await stack(), u = await open(app2), p = u.page;
  try {
    const local = app2.url + 'local/v1';
    // What an earlier version kept: the settings object as it was, with keys, the address of the local model, a
    // connector and what the memory holds.
    await u.sl(l => {
      const S = window.__sl.S;
      Object.assign(S, { name: 'Grace', localUrl: l, keys: { ...S.keys, openai: 'sk-test-openai', deepseek: 'sk-test-deepseek' },
        connectors: [{ id: 'k1', on: true, name: 'notes', url: 'https://notes.example.com/mcp', token: '' }],
        memory: { on: true, items: [{ id: 'm1', text: 'Grows roses on a balcony', at: Date.now() }] } });
      window.__sl.saveSettings(); return window.__sl.sync.push();
    }, local);
    await until('the old settings on the server', async () => { const s = await serverSettings(app2); return !!s && s.localUrl === local; });
    await u.reload();
    // Models & keys shows them, Personalization lists what the memory holds, the + menu the connector.
    const show = async () => {
      await u.sl(() => window.__sl.openSettingsTab('models'));
      const keys = await p.evaluate(() => ({ openai: document.getElementById('key-openai').value, deepseek: document.getElementById('key-deepseek').value, local: document.getElementById('fLocal').value }));
      await u.sl(() => window.__sl.openSettingsTab('personal'));
      await p.waitForFunction(() => /Grows roses on a balcony/.test(document.getElementById('setMemory').textContent));
      const name = await p.inputValue('#fName');
      await closeSettings(u);
      await p.click('#attach'); await p.locator('.menu button', { hasText: /^Connectors/ }).click();
      const connectors = await p.locator('.menu button', { hasText: /^notes/ }).count();
      await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
      return { ...keys, name, connectors };
    };
    const all = { openai: 'sk-test-openai', deepseek: 'sk-test-deepseek', local, name: 'Grace', connectors: 1 };
    assert.deepEqual(await show(), all);
    // A change in the new Settings keeps them all, here and on the server.
    await u.sl(() => window.__sl.openSettingsTab('general'));
    await p.fill('#fMax', '4096'); await p.press('#fMax', 'Enter'); await closeSettings(u);
    await u.sl(() => window.__sl.sync.push());
    const kept = s => !!s && s.maxTokens === 4096 && s.localUrl === local && s.keys.openai === 'sk-test-openai' && s.connectors.length === 1 && s.memory.items.length === 1;
    await until('the change and the old settings on the server', async () => kept(await serverSettings(app2)));
    assert.ok(kept(await stored(u)), 'and in this browser');
    // Encryption on (Security): the keys and the connector leave the settings in the open, the lock is kept, and after
    // the page loads again and is unlocked, Settings shows them as before.
    const PASS = 'correct horse battery staple';
    await u.sl(() => window.__sl.openSettingsTab('security'));
    await p.click('#lockRow button.btn-primary');
    await p.fill('#ed-p1', PASS); await p.fill('#ed-p2', PASS); await p.click('#edSave');
    await p.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
    await u.sl(() => window.__sl.openSettingsTab('general'));
    await p.fill('#fMax', '2048'); await p.press('#fMax', 'Enter'); await closeSettings(u);
    const open = await stored(u);
    assert.ok(open.lock && open.maxTokens === 2048 && !(open.keys || {}).openai && !(open.connectors || []).length && !('passwords' in open), 'no key in the open');
    await u.sl(() => window.__sl.sync.push());
    await until('the lock on the server', async () => { const s = await serverSettings(app2); return !!s && !!s.lock && s.maxTokens === 2048; });
    await p.reload();
    await p.waitForSelector('#unlock[open]'); await p.fill('#ulPass', PASS); await p.click('#ulGo');
    await p.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 15000 });
    await u.ready();
    assert.deepEqual(await show(), all);
    assert.deepEqual(u.errors.filter(e => !LOAD.test(e)), []);
  } finally { await u.close(); await app2.stop(); }
});

test('a button of the foot that hides while it has the focus gives the focus to Done: Save key, Discard, and Undo whose time is up', async () => {
  await openPage('models');
  try {
    // From the keyboard, after a key was typed: Save key keeps it, Discard puts back the saved one.
    for (const [button, key] of [['setSaveKey', 'sk-test-deepseek'], ['setDiscard', 'sk-test-other']]) {
      await page.fill('#key-deepseek', key);
      await page.focus('#' + button); await page.keyboard.press('Enter');
      assert.deepEqual({ foot: await foot(), focus: await focused() }, { foot: RULE, focus: 'setSave' }, button);
    }
    assert.deepEqual({ field: await page.inputValue('#key-deepseek'), kept: (await stored()).keys.deepseek }, { field: 'sk-test-deepseek', kept: 'sk-test-deepseek' });
    // Undo has the focus when its ten seconds are up (dropUndo is what the timer calls).
    await openPage('general');
    const was = await page.isChecked('#fTitles');
    await page.click('#fTitles'); await page.focus('#setUndo');
    await page.evaluate(async () => (await import('/app/ui/settings-save.js')).dropUndo());
    assert.deepEqual({ foot: await foot(), focus: await focused() }, { foot: RULE, focus: 'setSave' });
    await page.click('#fTitles');
    assert.equal(await page.isChecked('#fTitles'), was);
  } finally { await page.evaluate(() => { delete window.__sl.S.keys.deepseek; delete window.__sl.S.models.deepseek; window.__sl.saveSettings(); }); }
});

test('the note of the foot, a live region, is written only when its news changes: not for every key typed, nor for every pause in typing', async () => {
  // Every write of the note (role=status) is a change that a screen reader reads out.
  const watch = () => page.evaluate(() => {
    const n = document.getElementById('setFootNote'); window.noteWrites = [];
    if (window.noteWatch) window.noteWatch.disconnect();
    window.noteWatch = new MutationObserver(ms => ms.forEach(m => { if (m.addedNodes.length) window.noteWrites.push(n.textContent); }));
    window.noteWatch.observe(n, { childList: true, characterData: true, subtree: true });
  });
  const writes = () => page.evaluate(() => window.noteWrites);
  const was = await page.evaluate(() => ({ system: window.__sl.S.system, name: window.__sl.S.name }));
  try {
    // Fifteen keys typed in the address of the local model: one news, not saved yet.
    await openPage('models'); await watch();
    await page.focus('#fLocal'); await page.keyboard.type('http://10.0.0.5');
    assert.deepEqual(await writes(), ['Unsaved: Local model address']);
    await page.click('#setDiscard');
    // The instructions, saved after each of two pauses in typing, then the name: two news.
    await openPage('personal'); await watch();
    await page.focus('#fSystem');
    for (const part of ['Answer in Dutch.', ' Keep it short.']) { await page.keyboard.type(part); await page.waitForFunction(t => window.__sl.S.system.includes(t), part); }
    await page.focus('#fName'); await page.keyboard.type('Ada');
    await page.waitForFunction(() => document.getElementById('setFootNote').textContent === 'Saved: Your name');
    assert.deepEqual(await writes(), ['Saved: Instructions for every chat', 'Saved: Your name']);
  } finally {
    await page.evaluate(w => { if (window.noteWatch) window.noteWatch.disconnect(); Object.assign(window.__sl.S, w); window.__sl.saveSettings(); }, was);
  }
});

test('news from another device reaches the part of Settings with the focus, which keeps it; a part being typed in follows once the focus leaves it', async () => {
  const b = await second();
  const was = await page.evaluate(() => JSON.stringify(window.__sl.S.council.agents));
  await page.evaluate(async () => { window.__sl.S.keys.openai = 'sk-test-openai'; window.__sl.saveSettings(); await window.__sl.refreshModels(); });
  await ui.sl(() => window.__sl.sync.push());
  await pullUntil(b, () => !!window.__sl.S.keys.openai);
  const news = (fn, arg) => b.sl(fn, arg).then(() => b.sl(() => { window.__sl.saveSettings(); return window.__sl.sync.push(); }));
  const MODELS = 'https://api.openai.com/v1/models';
  try {
    // Modes › Multi-agent, the focus on the model of the first agent: B removes the third agent and adds another
    await ui.sl(() => window.__sl.openSettingsAt('setCouncil'));
    const ids = await ui.sl(() => window.__sl.S.council.agents.map(a => a.id));
    await page.focus('#councilModel-' + ids[0]);
    await news(id => { const S = window.__sl.S, security = { id: 'agent-security', name: 'Security', role: 'Look at security.', model: '' };
      S.council.agents = S.council.agents.filter(x => x.id !== id).concat([security]); }, ids[2]);
    await pullUntil(ui, () => window.__sl.S.council.agents.some(x => x.name === 'Security'));
    const names = () => page.$$eval('#setCouncil [data-key] .agent-name', ns => ns.map(n => n.textContent).join());
    await page.waitForFunction(() => !!document.querySelector('#setCouncil [data-key="agent-security"]'), null, { timeout: 3000 }).catch(() => {});
    assert.deepEqual([await names(), await focused()], ['Analyst,Critic,Security', 'councilModel-' + ids[0]]);
    // Add a service, with a name typed for another AI: B adds Gemini. Your AI services lists it at once; the part with
    // the typed name follows once the focus has left it, and what was typed stays.
    await ui.sl(() => window.__sl.openSettingsAt('svcOwnAddress'));
    await page.fill('#svcOwnName', 'My server');
    await news(() => { window.__sl.S.keys.gemini = 'AIza-test-key'; });
    await pullUntil(ui, () => !!document.querySelector('#setMine [data-svc="gemini"]'));
    assert.deepEqual([await page.textContent('#check-gemini'), await page.inputValue('#svcOwnName'), await focused()], ['Add', 'My server', 'svcOwnName']);
    await page.focus('#setSave');
    await page.waitForFunction(() => document.getElementById('check-gemini').textContent === 'Check key', null, { timeout: 3000 }).catch(() => {});
    assert.deepEqual([await page.textContent('#check-gemini'), await page.inputValue('#svcOwnName')], ['Check key', 'My server']);
    await page.fill('#svcOwnName', '');
    // Your AI services, the focus on Check of OpenAI while it checks: B removes OpenAI. Its row goes, the focus stays in
    // the list, and the check that ends after that leaves no note: OpenAI added again is not still being checked.
    const held = [];
    await page.route(MODELS, r => { held.push(r); });
    await ui.sl(() => window.__sl.openSettingsAt('mine-openai'));
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'mine-openai');
    await page.click('#mine-openai');
    await until('the check of OpenAI', async () => held.length > 0);
    await news(() => { const S = window.__sl.S; delete S.keys.openai; delete S.models.openai; });
    await pullUntil(ui, () => !window.__sl.S.keys.openai);
    await page.waitForFunction(() => !document.querySelector('#setMine [data-svc="openai"]'), null, { timeout: 3000 }).catch(() => {});
    const inList = () => page.evaluate(() => document.getElementById('setMine').contains(document.activeElement));
    assert.deepEqual([await page.locator('#setMine [data-svc="openai"]').count(), await inList()], [0, true]);
    const answered = page.waitForResponse(MODELS);
    for (const r of held.splice(0)) await r.fallback();
    await answered; await page.unroute(MODELS);
    await page.evaluate(async () => {
      const sl = window.__sl; sl.S.keys.openai = 'sk-test-openai'; sl.saveSettings(); await sl.refreshModels(); await sl.refreshPart('setMine');
    });
    assert.equal(await page.locator('#setMine [data-svc="openai"] .key-status').innerText(), '');
  } finally {
    await page.unroute(MODELS);
    await page.evaluate(w => {
      const S = window.__sl.S; S.council.agents = JSON.parse(w); for (const p of ['openai', 'gemini']) { delete S.keys[p]; delete S.models[p]; } window.__sl.saveSettings();
    }, was);
    await ui.sl(() => window.__sl.sync.push());
    await pullUntil(b, n => !window.__sl.S.keys.openai && !window.__sl.S.keys.gemini && window.__sl.S.council.agents.length === n, JSON.parse(was).length);
  }
});

// A part of Settings that draws a control without an id of its own (or with one made up anew each time) cannot give
// that control the focus back once it is drawn anew. Space or Enter would then change another setting than the one the
// person is on. News from another device (here: B changes its name, as any change there does, also a reply that adds
// to the costs) leaves such a control as it is; its part follows once the focus moves to a control it finds again.
test('news from another device leaves the focus on the control that has it, also one drawn without an id of its own, and its part follows once the focus moves on', async () => {
  const b = await second();
  const was = await page.evaluate(() => JSON.stringify({ agents: window.__sl.S.council.agents, name: window.__sl.S.name, rate: window.__sl.S.voice.rate }));
  await ui.sl(() => {
    const S = window.__sl.S; S.memory.items = [{ id: 'mem-tea', text: 'Likes tea', at: Date.now() }, { id: 'mem-ghent', text: 'Lives in Ghent', at: Date.now() }];
    window.__sl.saveSettings(); return window.__sl.sync.push();
  });
  await pullUntil(b, () => window.__sl.S.memory.items.length === 2);
  let n = 0;
  const news = async (fn = () => {}, arg) => {
    n++; await b.sl(fn, arg);
    await b.sl(n => { window.__sl.S.name = 'B ' + n; window.__sl.saveSettings(); return window.__sl.sync.push(); }, n);
    await pullUntil(ui, n => window.__sl.S.name === 'B ' + n, n);
    await sleep(400);
  };
  // What a screen reader says of the control with the focus: its name and, in a row, the name of that row.
  const onto = () => page.evaluate(() => {
    const a = document.activeElement; if (!a || a === document.body) return 'nothing';
    const words = n => [...n.childNodes].filter(x => x.nodeType === 3).map(x => x.textContent).join('').trim(), label = a.closest('label') || (a.labels && a.labels[0]);
    const row = a.closest('.mem-row, .set-row'), of = row && row.querySelector('.set-row-name, b');
    return (a.getAttribute('aria-label') || (label ? words(label) : a.textContent.trim())) + (of && of !== label ? ' · ' + of.textContent : '');
  });
  try {
    // Voice: the focus on Reading speed, while B makes reading faster. A sees it once the focus has left the part.
    await openPage('voice');
    const speed = page.locator('#voiceRate');
    await speed.focus();
    await news(() => { window.__sl.S.voice.rate = 1.3; });
    assert.equal(await onto(), 'Reading speed');
    await page.focus('#setSave');
    await page.waitForFunction(() => [...document.querySelectorAll('#setVoice select')].some(s => s.value === '1.3'), null, { timeout: 3000 }).catch(() => {});
    assert.equal(await speed.inputValue(), '1.3');
    // Personalization: the focus on Delete of a memory, which says the fact it is for
    await openPage('personal');
    await page.locator('#setMemory .mem-row', { hasText: 'Lives in Ghent' }).getByRole('button', { name: 'Delete' }).focus();
    await news();
    assert.equal(await onto(), 'Delete Lives in Ghent · Lives in Ghent');
    // Modes › Multi-agent: the focus on + Add agent, while B removes the third agent and adds another. The list shows it
    // once the focus is on the model of the first agent, which keeps it.
    await openPage('modes');
    const ids = await ui.sl(() => window.__sl.S.council.agents.map(a => a.id));
    await page.locator('#settings button', { hasText: 'Add agent' }).focus();
    await news(id => { const S = window.__sl.S, ethics = { id: 'agent-ethics', name: 'Ethics', role: 'Look at what is fair.', model: '' };
      S.council.agents = S.council.agents.filter(x => x.id !== id).concat([ethics]); }, ids[2]);
    assert.equal(await onto(), 'Add agent');
    await page.focus('#councilModel-' + ids[0]);
    await page.waitForFunction(() => !!document.querySelector('#setCouncil [data-key="agent-ethics"]'), null, { timeout: 3000 }).catch(() => {});
    const names = () => page.$$eval('#setCouncil [data-key] .agent-name', ns => ns.map(x => x.textContent).join());
    assert.deepEqual([await names(), await focused()], ['Analyst,Critic,Ethics', 'councilModel-' + ids[0]]);
    // Modes › Multi-agent: the focus on Connect of No local model
    await page.locator('#setCouncil .set-row', { hasText: 'No local model' }).getByRole('button', { name: 'Connect' }).focus();
    await news();
    assert.equal(await onto(), 'Connect · No local model');
    // Usage & costs: the focus on Prices
    await openPage('usage');
    await page.locator('#setUsage').getByRole('button', { name: 'Prices' }).focus();
    await news();
    assert.equal(await onto(), 'Prices');
  } finally {
    await page.evaluate(w => {
      const S = window.__sl.S; w = JSON.parse(w); S.council.agents = w.agents; S.name = w.name; S.voice.rate = w.rate; S.memory.items = []; window.__sl.saveSettings();
    }, was);
    await ui.sl(() => window.__sl.sync.push());
    await pullUntil(b, w => { const S = window.__sl.S; return !S.memory.items.length && S.name === w.name && S.council.agents.length === w.agents.length; }, JSON.parse(was));
  }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !LOAD.test(e)), []); });
