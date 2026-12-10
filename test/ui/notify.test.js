'use strict';
// Settings › Notifications and the notifications themselves (features/notify.js): this browser's permission, Send a test,
// what each switch notifies of, and a click on a notification, which opens its chat (web/sw.js, ui/install.js). The
// browser is stood in for: its permission is what the test says ('default' at first, and asking gives 'granted'), the
// service worker keeps what it is asked to show in window.__shown, and the page is in the background while
// window.__away is set. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/notify.test.js
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
const BROWSER = () => {
  const permission = () => sessionStorage.getItem('test.permission') || 'default';
  Object.defineProperty(Notification, 'permission', { get: permission, configurable: true });
  Notification.requestPermission = async () => { sessionStorage.setItem('test.permission', sessionStorage.getItem('test.answer') || 'granted'); return permission(); };
  window.__shown = [];
  const registration = { showNotification: async (title, options) => { window.__shown.push({ title, ...options }); } };
  navigator.serviceWorker.getRegistration = async () => registration;
  Object.defineProperty(document, 'hidden', { get: () => !!window.__away, configurable: true });
};

before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await ui.ctx.addInitScript(BROWSER); await ui.reload();
  await ui.use('anthropic', 'claude-haiku-5-5');
  // Chats keep their first words as their name.
  await ui.sl(() => { window.__sl.S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const openPage = id => ui.sl(t => window.__sl.openSettingsTab(t), id);
// Closes Settings, and gives its close event the moment it takes to come (what a page said is forgotten then).
async function closeSettings() {
  await page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  await page.waitForFunction(() => !document.getElementById('settings').open);
  await sleep(50);
}
beforeEach(async () => {
  await page.evaluate(() => { window.__away = false; window.__shown.length = 0; const c = document.getElementById('confirm'); if (c.open) document.getElementById('cfNo').click(); });
  await closeSettings();
});
const shown = () => page.evaluate(() => window.__shown.map(({ title, body, tag, data }) => ({ title, body, tag, data })));
const allowed = () => page.evaluate(() => sessionStorage.setItem('test.permission', 'granted'));
const lines = t => t.trim().replace(/\s*\n\s*/g, ' | ');
const status = text => page.waitForFunction(t => { const l = document.getElementById('notifyStatus'); return !!l && l.innerText === t; }, text, { timeout: 5000 });
const chatId = () => ui.sl(() => window.__sl.current().id);
// A reply in a new chat, sent while the page is in view or not; gives the id of the chat.
async function replyIn(text, { away = false } = {}) {
  await page.click('#newChat');
  await page.evaluate(a => { window.__away = a; }, away);
  await ui.say('say: ' + text); await ui.reply(new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  return chatId();
}
// The switches of the page: name, and whether each is on and can be changed.
const switches = () => page.locator('#setNotify input[role=switch]').evaluateAll(list => list.map(s => [s.labels[0].textContent, s.checked, !s.disabled]));
const flip = async (id, on) => { const s = page.locator('#' + id); if ((await s.isChecked()) !== on) await s.click(); await page.waitForFunction(([i, v]) => document.getElementById(i).checked === v, [id, on]); };

test('Allow, then Send a test shows a notification', async () => {
  await openPage('notify');
  assert.equal(await page.locator('#sec-notify .set-intro').innerText(), 'Messages from Sleutel while it is open in another tab or window. Set per device.');
  assert.deepEqual(await page.locator('#setNotify .set-section-title').allInnerTexts(), ['This browser', 'Notify me when']);
  // Not asked yet: Allow, and nothing to test.
  assert.equal(lines(await page.locator('#setNotify [data-row=notifyAllow]').innerText()), 'Notifications | Your browser asks once; change it later in its site settings. | Allow');
  assert.equal(await page.locator('#notifyTest').count(), 0);
  assert.deepEqual(await switches(), [['A reply is done', true, true], ['Show what was said', false, true], ['The computer waits for my OK', true, true], ['A scheduled task has a result', true, true]]);
  assert.equal(lines(await page.locator('#setNotify [data-row=notifyWords]').innerText()), 'Show what was said | Puts the start of the reply in the notification. Always off while encryption is on.');
  assert.equal(await page.locator('#setNotify [data-row=notifyWords]').evaluate(r => r.classList.contains('is-sub')), true, 'under A reply is done');
  // Allow: the browser asks, and the row says what it answered; the focus goes to Send a test.
  await page.click('#notifyAllow');
  await status('Notifications are allowed in this browser.');
  assert.equal(lines(await page.locator('#setNotify [data-row=notifyState]').innerText()), 'Notifications | Your browser asks once; change it later in its site settings. | Allowed | Notifications are allowed in this browser.');
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'notifyTest');
  assert.equal(lines(await page.locator('#setNotify [data-row=notifyTest]').innerText()), 'Send a test | Shows a notification now. | Send a test');
  await page.click('#notifyTest');
  await status('Sent. It shows at the edge of your screen, or in the list of notifications of your device.');
  assert.deepEqual(await shown(), [{ title: 'Notifications work', body: 'This is how Sleutel lets you know.', tag: 'test', data: { chat: '' } }]);
  // Blocked in the browser: the row says where that is changed, and there is nothing to test.
  await page.evaluate(() => sessionStorage.setItem('test.permission', 'denied'));
  await closeSettings(); await openPage('notify');
  assert.equal(lines(await page.locator('#setNotify [data-row=notifyState]').innerText()), "Notifications | Allow notifications for this site in your browser's site settings. | Blocked in the browser");
  assert.equal(await page.locator('#notifyTest').count(), 0);
  // Asked and refused: Allow says so.
  await page.evaluate(() => { sessionStorage.setItem('test.permission', 'default'); sessionStorage.setItem('test.answer', 'denied'); });
  await closeSettings(); await openPage('notify');
  await page.click('#notifyAllow');
  await status('The browser blocks notifications for this site.');
  await page.evaluate(() => { sessionStorage.removeItem('test.answer'); });
  await allowed();
});

test('a reply done in the background notifies, one in view does not', async () => {
  await allowed();
  const id = await replyIn('Done while you were away.', { away: true });
  await page.waitForFunction(() => window.__shown.length === 1);
  assert.deepEqual(await shown(), [{ title: 'Sleutel', body: 'A reply is done.', tag: 'reply-' + id, data: { chat: id } }]);
  await replyIn('Done while you looked.');
  await sleep(300);
  assert.equal((await shown()).length, 1, 'nothing while Sleutel is in view');
  // Show what was said: the name of the chat and the start of the reply.
  await openPage('notify'); await flip('notifyWords', true); await closeSettings();
  const said = await replyIn('The report is ready.', { away: true });
  await page.waitForFunction(() => window.__shown.length === 2);
  const title = await ui.sl(() => window.__sl.current().title);
  assert.deepEqual((await shown())[1], { title, body: 'The report is ready.', tag: 'reply-' + said, data: { chat: said } });
  // Switched off: nothing.
  await openPage('notify'); await flip('notifyWords', false); await flip('notifyReply', false); await closeSettings();
  await replyIn('Done with the switch off.', { away: true });
  await sleep(300);
  assert.equal((await shown()).length, 2);
  // The switches are kept in this browser, not in the settings that every device shares.
  const kept = await page.evaluate(async () => { const { LSK } = await import('/app/core/storage.js'); return JSON.parse(localStorage.getItem(LSK('notify.v1'))); });
  assert.deepEqual(kept, { reply: false, waiting: true, tasks: true, words: false });
  assert.equal(await ui.sl(() => 'notify' in window.__sl.S), false);
  await openPage('notify'); await flip('notifyReply', true); await closeSettings();
});

// What the page asks of the sandbox on the server, answered here: a question needs no runner, and nothing runs.
const SANDBOX = { images: [{ key: 'base', title: 'Base' }], nets: ['none', 'limited', 'open'], storage: ['ram', 'disk'], features: ['packages', 'workdir'], defaults: {}, limits: {}, sandboxes: [] };
test('a command that waits for your OK notifies', async () => {
  await allowed();
  await page.route('**/api/sandbox/status', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(SANDBOX) }));
  try {
    await ui.sl(() => { const S = window.__sl.S; S.sandbox.on = true; S.sandbox.approve = 'always'; window.__sl.saveSettings(); });
    await page.click('#newChat');
    await page.evaluate(() => { window.__away = true; });
    await ui.say('run: echo waits-for-an-ok');
    const ask = page.locator('#thread .cmd-ask');
    await ask.waitFor();
    const id = await chatId();
    await page.waitForFunction(() => window.__shown.length === 1);
    assert.deepEqual(await shown(), [{ title: 'Sleutel', body: 'A command waits for your OK.', tag: 'waiting-' + id, data: { chat: id } }]);
    // Skip: the reply ends, in the background, and says so too.
    await ask.getByRole('button', { name: 'Skip', exact: true }).click();
    await page.waitForFunction(() => window.__shown.length === 2);
    assert.deepEqual((await shown())[1], { title: 'Sleutel', body: 'A reply is done.', tag: 'reply-' + id, data: { chat: id } });
    // Switched off: a question that waits is not told.
    await openPage('notify'); await flip('notifyWaiting', false); await closeSettings();
    await page.evaluate(() => { window.__away = true; });
    await ui.say('run: echo waits-again');
    await page.locator('#thread .cmd-ask').waitFor();
    await sleep(300);
    assert.equal((await shown()).length, 2);
    await page.locator('#thread .cmd-ask').getByRole('button', { name: 'Skip', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .cmd-ask'));
    await openPage('notify'); await flip('notifyWaiting', true); await closeSettings();
  } finally {
    await page.unroute('**/api/sandbox/status');
    await ui.sl(() => { const S = window.__sl.S; S.sandbox.on = false; S.sandbox.approve = 'never'; window.__sl.saveSettings(); });
  }
});

// A request to the API of the same person, as another device of theirs makes it.
const api = (method, route, body) => fetch(app.url + 'api' + route, { method, headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined }).then(r => r.json());
// Runs a scheduled task on the server now, which adds its question and result to the chat of the task (api/lib/tasks.js),
// and waits until the run is done. The page hears of it with its next pull from the server.
async function runTask(id) {
  await api('PUT', '/tasks', { tasks: [{ id, title: 'Morning check', prompt: 'say: The servers are fine.', time: '08:00', repeat: 'daily', days: [], tz: 'Europe/Brussels', provider: 'anthropic', model: 'claude-haiku-5-5', web: false, enabled: true }] });
  await api('POST', `/tasks/${id}/run`, {});
  for (let tries = 0; tries < 100; tries++) {
    const t = (await api('GET', '/tasks')).tasks.find(x => x.id === id);
    if (t && t.lastResult === 'ok') return;
    if (t && t.lastResult && t.lastResult !== 'running') throw new Error('the task ended with ' + t.lastResult);
    await sleep(100);
  }
  throw new Error('the task did not end');
}
const pull = () => ui.sl(() => window.__sl.sync.pull());
test('a result of a scheduled task that reaches this browser in the background notifies, once', async () => {
  await allowed();
  try {
    await page.evaluate(() => { window.__away = true; });
    await runTask('notify-task'); await pull();
    await page.waitForFunction(() => window.__shown.length === 1);
    const chat = await ui.sl(() => window.__sl.chats.find(c => c.taskId === 'notify-task').id);
    assert.deepEqual(await shown(), [{ title: 'Sleutel', body: 'A scheduled task has a result.', tag: 'task-' + chat, data: { chat } }]);
    // The next pull brings nothing new: no second notification.
    await pull(); await sleep(300);
    assert.equal((await shown()).length, 1);
    // A result that reached this browser while Sleutel was in view is no news once it is in the background.
    await page.evaluate(() => { window.__away = false; });
    await runTask('notify-task'); await pull();
    await page.waitForFunction(id => window.__sl.chats.find(c => c.id === id).messages.length === 4, chat);
    await page.evaluate(() => { window.__away = true; });
    await pull(); await sleep(300);
    assert.equal((await shown()).length, 1);
    // Switched off: nothing.
    await openPage('notify'); await flip('notifyTasks', false); await closeSettings();
    await page.evaluate(() => { window.__away = true; });
    await runTask('notify-task'); await pull();
    await page.waitForFunction(id => window.__sl.chats.find(c => c.id === id).messages.length === 6, chat);
    await sleep(300);
    assert.equal((await shown()).length, 1);
  } finally {
    await page.evaluate(() => { window.__away = false; });
    await openPage('notify'); await flip('notifyTasks', true); await closeSettings();
    await api('PUT', '/tasks', { tasks: [] });
  }
});

test('with encryption on, the notification never shows what was said', async () => {
  await allowed();
  await openPage('notify'); await flip('notifyWords', true); await closeSettings();
  const PASS = 'correct horse battery staple';
  await ui.sl(() => window.__sl.openSettingsAt('lockRow'));
  await page.click('#lockRow button:has-text("Encrypt with a passphrase")');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS); await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 20000 });
  try {
    // The switch is off, and cannot be turned on, while encryption is on; what it was set to stays for later.
    await closeSettings(); await openPage('notify');
    assert.deepEqual((await switches())[1], ['Show what was said', false, false]);
    await closeSettings();
    const id = await replyIn('The passphrase is in the drawer.', { away: true });
    await page.waitForFunction(() => window.__shown.length === 1);
    assert.deepEqual(await shown(), [{ title: 'Sleutel', body: 'A reply is done.', tag: 'reply-' + id, data: { chat: id } }]);
    assert.doesNotMatch(JSON.stringify(await page.evaluate(() => window.__shown)), /drawer|passphrase/i);
  } finally {
    await ui.sl(() => window.__sl.openSettingsAt('lockRow'));
    await page.click('#lockRow button:has-text("Turn encryption off")'); await page.click('#cfYes');
    await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is off');
    await closeSettings();
  }
  // Off again: the switch is back as it was.
  await openPage('notify');
  assert.deepEqual((await switches())[1], ['Show what was said', true, true]);
  await flip('notifyWords', false); await closeSettings();
});

test('a click on a notification opens its chat', async () => {
  const first = await replyIn('First chat.'), second = await replyIn('Second chat.');
  assert.equal(await chatId(), second);
  // The service worker tells an open Sleutel which chat a clicked notification is about.
  const told = msg => page.evaluate(m => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: m })), msg);
  await told({ type: 'open-chat', id: first });
  await page.waitForFunction(id => window.__sl.current() && window.__sl.current().id === id, first);
  // Settings closes for it.
  await openPage('notify');
  await told({ type: 'open-chat', id: second });
  await page.waitForFunction(id => !document.getElementById('settings').open && window.__sl.current().id === id, second);
  // A message of another kind, or without a chat, opens nothing.
  await told({ type: 'something-else', id: first });
  await told({ type: 'open-chat', id: '' });
  await sleep(200);
  assert.equal(await chatId(), second);
  // With no window of Sleutel open, the worker opens /?chat=<id>: the page opens that chat, and the address is plain again.
  await page.goto(app.url + '?chat=' + encodeURIComponent(first));
  await ui.ready();
  await page.waitForFunction(id => window.__sl.current() && window.__sl.current().id === id, first);
  assert.equal(await page.evaluate(() => location.search), '');
  assert.match(await page.locator('#thread').innerText(), /First chat\./);
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
