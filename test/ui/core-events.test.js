'use strict';
// What the lower layers tell (core/events.js) reaches the screen through the listeners main.js adds: the names on the
// model button, the pills, how sync is doing, a notice, and what another device changed: the theme, the model, the lock.
// Each listener is checked by what only it paints, so that a listener that is lost shows here.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { stack, open, done, sleep } = require('./lib');

let app, ui, other;
before(async () => { app = await stack(); ui = await open(app); });
after(async () => { if (other) await other.close(); if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const PASS = 'correct horse battery staple';
const textOf = (u, id) => u.page.evaluate(i => document.getElementById(i).textContent, id);
// The settings the server holds for this account now (null before any were sent).
const serverSettings = () => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: app.apiPort, path: '/api/sync?since=0' }, r => {
    let s = ''; r.on('data', d => { s += d; });
    r.on('end', () => { try { const j = JSON.parse(s); resolve(j.settings ? j.settings.data : null); } catch (e) { reject(e); } });
  }).on('error', reject);
});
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
// that wait to go up would be kept over the ones another device sends.
const inStep = u => until('the settings of a device and of the server are the same', async () => {
  await u.sl(() => window.__sl.sync.pull());
  const mine = await u.sl(() => { const { sideClosed, ...rest } = window.__sl.S; return JSON.parse(JSON.stringify(rest)); });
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

test('the pills follow the service that is chosen: a tool the service cannot use is shown as off', async () => {
  const web = () => ui.page.evaluate(() => { const p = [...document.querySelectorAll('#modes .pill')].find(x => x.textContent === 'Web search'); return p ? p.className : null; });
  try {
    await ui.sl(() => { const sl = window.__sl; sl.S.webSearch = true; sl.saveSettings(); sl.renderModes(); });
    assert.equal(await web(), 'pill');
    await ui.use('deepseek', 'deepseek-flash');
    assert.equal(await web(), 'pill is-off');
    await ui.use('anthropic', 'claude-haiku-5-5');
    assert.equal(await web(), 'pill');
  } finally { await putBack(); }
  assert.equal(await web(), null);
});

test('how sync is doing shows in Settings and under the name: synced, offline while the server cannot be reached, synced again', async () => {
  const state = () => ui.page.evaluate(() => { const s = document.getElementById('syncState'); return { text: s.textContent, cls: s.className, under: document.getElementById('userState').textContent }; });
  await inStep(ui);
  const start = await state();
  assert.match(start.text, /^Synced at \S/); assert.doesNotMatch(start.text, /encrypted/); assert.equal(start.cls, 'sync-state');
  assert.doesNotMatch(start.under, /Offline/);
  const away = /\/api\/(sync|settings)\b/;
  await ui.page.route(away, route => route.abort());
  try {
    // A change waits to go up, so the push that follows the failed pull fails too, and the state stays as it is.
    await ui.sl(async () => { const sl = window.__sl; sl.S.name = 'Ada'; sl.saveSettings(); await sl.sync.pull(); });
    await ui.page.waitForFunction(() => document.getElementById('syncState').textContent === 'Offline. Changes sync when the server can be reached.');
    const offline = await state();
    assert.equal(offline.cls, 'sync-state bad');
    assert.equal(offline.under, 'Offline. Changes sync later');
  } finally {
    await ui.sl(() => { const sl = window.__sl; sl.S.name = ''; sl.saveSettings(); });      // nothing is left to go up
    await ui.page.unroute(away);
  }
  await pullUntil(ui, () => /^Synced at \S/.test(document.getElementById('syncState').textContent));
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

test('encryption turned on on another device: this one asks for the passphrase, and shows the chats again once unlocked', async () => {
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
  assert.equal(await ui.page.locator('#chatList .chat-item').count(), 0, 'what this device held is put away until it is unlocked');
  assert.equal(await textOf(ui, 'syncState'), 'Locked. Unlock to sync.');
  await ui.page.fill('#ulPass', PASS); await ui.page.click('#ulGo');
  await ui.page.waitForFunction(() => !document.getElementById('unlock').open, null, { timeout: 15000 });
  await pullUntil(ui, () => document.querySelectorAll('#chatList .chat-item').length === 1 && /^Synced at .+, encrypted$/.test(document.getElementById('syncState').textContent));
});

// With encryption on and unlocked, as the test before leaves this device.
test('a notice of the layers below is shown: the encrypted copy no longer fits in this browser', async () => {
  await ui.sl(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (/\.vault\.v1$/.test(k)) { Storage.prototype.setItem = set; throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
      return set.call(this, k, v);
    };
    window.__sl.saveChats();
  });
  await ui.page.waitForFunction(() => document.getElementById('toast').textContent === 'Browser storage is full. Export and delete old chats to keep saving.', null, { timeout: 5000 });
});

test('the pages logged no errors', () => {
  const real = l => l.filter(e => !/Failed to load resource/.test(e));
  assert.deepEqual(real(ui.errors), []);
  assert.deepEqual(real(other ? other.errors : []), []);
});
