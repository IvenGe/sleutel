'use strict';
// What the lower layers tell (core/events.js) reaches the screen through the listeners main.js adds: the names on the
// model button, the pills, how sync is doing, a notice, and what another device changed: the theme, the model, the lock.
// Each listener is checked by what only it paints, so that a listener that is lost shows here.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, other;
before(async () => { app = await stack(); ui = await open(app); });
after(async () => { if (other) await other.close(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const PASS = 'correct horse battery staple';
const textOf = (u, id) => u.page.evaluate(i => document.getElementById(i).textContent, id);
// The settings the server holds for this account now (null before any were sent), read as a device of Release 1 reads
// them (test/ui/sync-probe.js).
const serverSettings = () => probe.settingsOnServer(app);
async function until(what, fn, ms = 30000) {
  for (const end = Date.now() + ms; !(await fn());) { if (Date.now() > end) throw new Error('waited in vain: ' + what); await sleep(200); }
}
// Device u asks the server for news until fn holds in its page (by itself it asks only every half minute).
async function pullUntil(u, fn, arg, ms = 30000) {
  for (const end = Date.now() + ms; ;) {
    await u.sl(() => window.__sl.sync.pull());
    try { await u.page.waitForFunction(fn, arg, { timeout: 2000, polling: 100 }); return; } catch (e) { if (Date.now() > end) throw e; }
  }
}
// Device u and the server hold the same settings: what u changed went up, and u took what the server has. Settings
// that wait to go up would be kept over the ones another device sends. What each device keeps for itself (the sidebar,
// the lists of models it fetched: core/sync-rules.js syncedSettings) never goes up.
const inStep = u => until('the settings of a device and of the server are the same', async () => {
  await u.sl(() => window.__sl.sync.pull());
  const mine = await u.sl(async () => JSON.parse(JSON.stringify((await import('/app/core/sync-rules.js')).syncedSettings(window.__sl.S))));
  try { assert.deepEqual(mine, await serverSettings()); return true; } catch { return false; }
});
// A second device of the same person, opened when a test first needs it.
const second = async () => other || (other = await open(app));
// What the first tests change on this device, as it was at the start; put back also when a test fails halfway.
const putBack = async () => {
  await ui.sl(() => { const sl = window.__sl; Object.assign(sl.S, { effort: 'medium', webSearch: false, name: '' }); sl.saveSettings(); sl.renderModes(); });
  await ui.use('anthropic', 'claude-haiku-5-5');
};

test('the button below the message box names the model and the effort, at the start and after another one is chosen', async () => {
  try {
    assert.equal(await textOf(ui, 'modelName'), 'Claude Haiku 5.5');
    assert.equal(await textOf(ui, 'effortName'), 'Medium');
    await ui.use('openai', 'gpt-6-sol');
    assert.equal(await textOf(ui, 'modelName'), 'gpt-6-sol');
    await ui.sl(async () => { const sl = window.__sl; sl.S.effort = 'high'; sl.saveSettings(); await sl.refreshModels(); });
    assert.equal(await textOf(ui, 'effortName'), 'High');
    await ui.sl(async () => { const sl = window.__sl; sl.S.effort = 'medium'; sl.saveSettings(); await sl.refreshModels(); });
    await ui.use('anthropic', 'claude-haiku-5-5');
    assert.equal(await textOf(ui, 'modelName'), 'Claude Haiku 5.5');
    assert.equal(await textOf(ui, 'effortName'), 'Medium');
  } finally { await putBack(); }
});

// The pill of Web search has no menu: its text is plain text, next to its cross. Greyed out, its text is a button that
// says why, as a touch screen shows no tooltip.
test('the pills follow the service that is chosen: a tool the service cannot use is shown as off', async () => {
  const web = () => ui.page.evaluate(() => {
    const p = [...document.querySelectorAll('#modes .pill')].find(x => x.querySelector('.pill-text').textContent === 'Web search');
    return p ? [p.className, ...[...p.children].map(c => `${c.tagName.toLowerCase()}.${c.className}${c.getAttribute('aria-label') ? ' ' + c.getAttribute('aria-label') : ''}`)].join(' | ') : null;
  });
  const shown = off => `pill${off ? ' is-off' : ''} | ${off ? 'button' : 'span'}.pill-text | button.pill-x Turn off Web search`;
  try {
    await ui.sl(() => { const sl = window.__sl; sl.S.webSearch = true; sl.saveSettings(); sl.renderModes(); });
    assert.equal(await web(), shown(false));
    await ui.use('deepseek', 'deepseek-flash');
    assert.equal(await web(), shown(true));
    await ui.page.click('#modes .pill.is-off .pill-text');
    await ui.page.waitForFunction(() => { const t = document.getElementById('toast');
      return t.classList.contains('is-on') && t.textContent === 'Not available for this model. Works with Anthropic and OpenAI models.'; }, null, { timeout: 5000 });
    await ui.use('anthropic', 'claude-haiku-5-5');
    assert.equal(await web(), shown(false));
  } finally { await putBack(); }
  assert.equal(await web(), null);
});

test('how sync is doing shows in Settings and under the name: synced, offline while the server cannot be reached, synced again', async () => {
  const state = () => ui.page.evaluate(() => { const s = document.getElementById('syncState'); return { text: s.textContent, cls: s.className, under: document.getElementById('userState').textContent }; });
  await inStep(ui);
  const start = await state();
  assert.match(start.text, /^Everything is on the server\. Checked at \S/); assert.doesNotMatch(start.text, /encrypted/); assert.equal(start.cls, 'sync-state');
  assert.doesNotMatch(start.under, /Offline/);
  const away = /\/api\/(sync|settings)\b/;
  await ui.page.route(away, route => route.abort());
  try {
    // A change waits to go up, so the push that follows the failed pull fails too, and the state stays as it is. The line
    // counts it (SYNC-DESIGN 5.11 row 11).
    await ui.sl(async () => { const sl = window.__sl; sl.S.name = 'Ada'; sl.saveSettings(); await sl.sync.pull(); });
    await ui.page.waitForFunction(() => document.getElementById('syncState').textContent === 'Offline. 1 change is only on this device.');
    const offline = await state();
    assert.equal(offline.cls, 'sync-state bad');
    assert.equal(offline.under, 'Offline. Changes sync later');
  } finally {
    await ui.sl(() => { const sl = window.__sl; sl.S.name = ''; sl.saveSettings(); });      // nothing is left to go up
    await ui.page.unroute(away);
  }
  await pullUntil(ui, () => /^Everything is on the server\. Checked at \S/.test(document.getElementById('syncState').textContent));
  const back = await state();
  assert.equal(back.cls, 'sync-state');
  assert.equal(back.under, start.under);
});

test('what another device changed in the settings shows here after a pull: the theme and the model', async () => {
  await inStep(ui);
  assert.equal(await ui.page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  assert.equal(await textOf(ui, 'modelName'), 'Claude Haiku 5.5');
  await second();
  await other.sl(() => { const sl = window.__sl, S = sl.S; S.theme = 'light'; S.provider = 'anthropic'; S.model = 'claude-sonnet-5'; S.modelPicked = true; sl.saveSettings(); });
  await until('the settings of the other device on the server', async () => { const s = await serverSettings(); return !!s && s.theme === 'light' && s.model === 'claude-sonnet-5'; });
  await pullUntil(ui, () => document.documentElement.dataset.theme === 'light' && document.getElementById('modelName').textContent === 'Claude Sonnet 5');
});

// Step L3a (SYNC-DESIGN 6.6, ask-on): this device keeps what it holds while it asks, and says so on its sync line; before,
// it put its chats away until it was unlocked.
test('encryption turned on on another device: this one asks for the passphrase, keeps its chats meanwhile, and syncs encrypted once it is given', async () => {
  await second();
  await other.say('say: written before the lock');
  await other.reply(/written before the lock/);
  await pullUntil(ui, () => document.querySelectorAll('#chatList .chat-item').length === 1);
  await inStep(ui);
  await other.sl(() => window.__sl.openSettingsTab('privacy'));
  await other.page.click('#lockRow button:has-text("Encrypt with a passphrase")');
  await other.page.fill('#ed-p1', PASS); await other.page.fill('#ed-p2', PASS); await other.page.click('#edSave');
  await other.page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
  await until('the lock on the server', async () => { const s = await serverSettings(); return !!s && !!s.lock; });
  await pullUntil(ui, () => document.getElementById('unlock').open);
  assert.equal(await ui.page.locator('#chatList .chat-item').count(), 1, 'what this device holds stays while it asks');
  assert.match(await textOf(ui, 'syncState'), /^Encryption was turned on on another device\. Enter the passphrase to go on syncing/);
  await ui.page.fill('#ulPass', PASS); await ui.page.click('#ulGo');
  await ui.page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 15000 });
  await pullUntil(ui, () => document.querySelectorAll('#chatList .chat-item').length === 1 && /^Everything is on the server, encrypted\. Checked at /.test(document.getElementById('syncState').textContent));
});

// With encryption on and unlocked, as the test before leaves this device; this one leaves it so too.
test('the Encryption row of an open Settings follows the lock another device removed or set, and a Lock now left over empties nothing', async () => {
  const row = () => ui.page.$$eval('#lockRow button', b => b.map(x => x.textContent));
  const ON = ['Change passphrase', 'Lock now', 'Turn encryption off'], OFF = ['Encrypt with a passphrase'];
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  assert.deepEqual(await row(), ON);
  // A Lock now from before the lock went (the row not yet drawn anew) neither closes Settings nor empties this device.
  const chats = await ui.sl(() => window.__sl.chats.length);
  const left = await ui.sl(() => {
    const S = window.__sl.S, lock = S.lock; delete S.lock;
    try { [...document.querySelectorAll('#lockRow button')].find(b => b.textContent === 'Lock now').click(); } finally { S.lock = lock; }
    return new Promise(r => setTimeout(() => r({ settings: document.getElementById('settings').open, unlock: document.getElementById('unlock').open,
      chats: window.__sl.chats.length, key: !!window.__sl.app.vaultKey }), 400));
  });
  assert.deepEqual(left, { settings: true, unlock: false, chats, key: true });
  await ui.page.evaluate(() => document.getElementById('settings').close());
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  assert.deepEqual(await row(), ON);
  // The other device turns encryption off: the row here offers to encrypt, and the focus stays in the row.
  await ui.page.focus('#lockRow button:has-text("Change passphrase")');
  await other.sl(() => window.__sl.openSettingsTab('security'));
  await other.page.click('#lockRow button:has-text("Turn encryption off")'); await other.page.click('#cfYes');
  await other.page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is off');
  await other.sl(() => window.__sl.sync.push());
  await until('no lock on the server', async () => { const s = await serverSettings(); return !!s && !s.lock; });
  // The other device's settings carry the proof that it turned encryption off, sealed with the key this one has: this
  // device follows by itself (step L3b; without the proof it would ask, step L3a).
  await pullUntil(ui, () => !window.__sl.S.lock || (document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Encryption is off for your account'));
  assert.equal(await ui.sl(() => !!window.__sl.S.lock), false, 'it followed without a question');
  assert.deepEqual(await row(), OFF);
  assert.equal(await ui.page.evaluate(() => document.activeElement.textContent), 'Encrypt with a passphrase');
  assert.match(await textOf(ui, 'lockHelp'), /^Encrypt your chats/);
  // It turns encryption on again: this one asks for the passphrase. Changed with the repair of the no-function-lost lens:
  // its open Settings stays under the question (it closed, and an editor open there lost what was typed in it); this
  // device has no lock, so nothing it shows is sealed. A passphrase changed elsewhere still closes it (vault-safety).
  // Once unlocked, the row offers to lock.
  await other.page.click('#lockRow button:has-text("Encrypt with a passphrase")');
  await other.page.fill('#ed-p1', PASS); await other.page.fill('#ed-p2', PASS); await other.page.click('#edSave');
  await other.page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
  await until('the lock on the server', async () => { const s = await serverSettings(); return !!s && !!s.lock; });
  await pullUntil(ui, () => document.getElementById('unlock').open);
  assert.equal(await ui.page.evaluate(() => document.getElementById('settings').open), true);
  await ui.page.fill('#ulPass', PASS); await ui.page.click('#ulGo');
  await ui.page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 15000 });
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  assert.deepEqual(await row(), ON);
  await pullUntil(ui, () => /^Everything is on the server, encrypted\. Checked at /.test(document.getElementById('syncState').textContent));
});

// With encryption on and unlocked, as the test before leaves this device. With sync on the notice says that the latest
// changes are only in this tab until they reach the server (core/save.js, SYNC-DESIGN 5.12); without sync it says what it
// said before.
test('a notice of the layers below is shown: the encrypted copy no longer fits in this browser', async () => {
  await ui.sl(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (/\.vault\.v1$/.test(k)) { Storage.prototype.setItem = set; throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
      return set.call(this, k, v);
    };
    window.__sl.saveChats();
  });
  await ui.page.waitForFunction(() => document.getElementById('toast').textContent === 'Browser storage is full; your latest changes are only in this tab until they reach the server.', null, { timeout: 5000 });
});

test('the pages logged no errors', () => {
  const real = l => l.filter(e => !/Failed to load resource/.test(e));
  assert.deepEqual(real(ui.errors), []);
  assert.deepEqual(real(other ? other.errors : []), []);
});
