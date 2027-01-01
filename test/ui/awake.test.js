'use strict';
// IMPROVE4 note 22 (ideas-5 of the review of 0cd4726): the screen of a device stays on while Sleutel works. While the
// thread is busy (a reply, its commands, a work plan) and the page is in view, features/awake.js holds a screen wake
// lock, and lets go once the work is done, after a Stop, when the switch is turned off, and 10 minutes after the thread
// last changed (a reply that waits for an OK); hidden and shown again it asks again. The switch (Settings › General › On
// this device) is kept in this browser only: on by default on a touch screen, off on a computer; a browser without a
// wake lock cannot turn it on. Here the browser's wake lock is a stand-in that records what was asked. With a Sleutel of
// its own (see lib.js), on the shared runner as the other browser tests (the wait for an OK needs its sandbox):
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test --test-concurrency=1 test/ui/awake.test.js
// Seen failing at 5a0c459: nothing asked for the screen to stay on during a reply (the probe ideas PROBE4 of the review:
// {"requested":[],"apiThere":true}).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app;
before(async () => {
  app = await stack();
  // A reply long enough to look at while it is written: 64 pieces, 80 ms apart.
  app.model.script(req => req.stream && /^long run/m.test(req.said || '') && !(req.results || []).length ? { text: 'word '.repeat(600), pace: 80 } : undefined);
});
after(async () => { if (app) await app.stop(); await done(); });

const PHONE = { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } };
// The browser's wake lock, as a stand-in that records each request and release; release() of the last lock is what the
// browser does by itself when the page is hidden.
const stubWakeLock = () => {
  window.__wake = { asked: [], released: 0 };
  const stub = { request: async type => {
    window.__wake.asked.push(type);
    const s = new EventTarget(); s.type = type; s.released = false;
    s.release = async () => { if (s.released) return; s.released = true; window.__wake.released++; s.dispatchEvent(new Event('release')); };
    window.__wake.last = s;
    return s;
  } };
  Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, get: () => stub });
};
const noWakeLock = () => Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, get: () => undefined });
const wake = page => page.evaluate(() => ({ asked: window.__wake.asked.length, released: window.__wake.released }));
const until = async (page, what, fn, arg, ms = 20000) => { try { await page.waitForFunction(fn, arg, { timeout: ms, polling: 50 }); } catch { throw new Error('waited for ' + what + ': ' + JSON.stringify(await wake(page).catch(() => null))); } };
const busy = page => until(page, 'a busy thread', () => document.getElementById('thread').getAttribute('aria-busy') === 'true');
const idle = page => until(page, 'the reply to end', () => document.getElementById('thread').getAttribute('aria-busy') === 'false' && document.getElementById('send').getAttribute('aria-label') === 'Send message', null, 60000);
async function device(opts, init = stubWakeLock) {
  const ui = await open(app, opts);
  await ui.ctx.addInitScript(init);
  await ui.reload();
  return ui;
}

test('on a phone a reply keeps the screen on once, and lets it go when it is done; a Stop lets go too', async () => {
  const ui = await device(PHONE), page = ui.page;
  try {
    await ui.say('long run one');
    await busy(page);
    await until(page, 'one request', () => window.__wake.asked.length === 1);
    assert.deepEqual(await page.evaluate(() => window.__wake.asked), ['screen']);
    await idle(page);
    await until(page, 'its release', () => window.__wake.released === 1);
    assert.deepEqual(await wake(page), { asked: 1, released: 1 }, 'asked once during the reply, let go after it');
    // A Stop in the middle lets go as well.
    await ui.say('long run two');
    await busy(page);
    await until(page, 'a second request', () => window.__wake.asked.length === 2);
    await page.tap('#send');                                   // Stop reply
    await idle(page);
    await until(page, 'the release after Stop', () => window.__wake.released === 2);
    assert.deepEqual(await wake(page), { asked: 2, released: 2 });
    assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await ui.close(); }
});

// Fix round of IMPROVE4 step 7: another chat opened while a reply is written shows a thread that is not busy, but the
// reply goes on; the screen stays on until it is done. Seen failing before the fix: {asked:1, released:1} right after
// the other chat was opened, while the reply was still being written (probe p1 B of the check of the step).
test('another chat opened while a reply is written keeps the screen on until that reply is done', async () => {
  const ui = await device(PHONE), page = ui.page;
  try {
    await ui.say('say: the other chat');
    await ui.reply(/the other chat/);
    const other = await ui.sl(() => window.__sl.app.currentId);
    await ui.sl(() => window.__sl.newChat());
    await page.evaluate(() => { window.__wake.asked = []; window.__wake.released = 0; });   // the first reply held it too
    await ui.say('long run eight');
    await busy(page);
    await until(page, 'one request', () => window.__wake.asked.length === 1);
    await ui.sl(id => window.__sl.openChat(id), other);
    await until(page, 'the other chat on screen', () => document.getElementById('thread').getAttribute('aria-busy') === 'false');
    await sleep(500);
    const mid = await page.evaluate(() => ({ asked: window.__wake.asked.length, released: window.__wake.released, writing: !!window.__sl.app.streaming }));
    assert.deepEqual(mid, { asked: 1, released: 0, writing: true }, 'still held while the reply in the first chat is written');
    await page.waitForFunction(() => !window.__sl.app.streaming, null, { timeout: 60000 });
    await until(page, 'the release once that reply is done', () => window.__wake.released === 1);
    assert.deepEqual(await wake(page), { asked: 1, released: 1 });
    assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await ui.close(); }
});

test('hidden and shown again while the reply goes on, the page asks again (the browser let go of it)', async () => {
  const ui = await device(PHONE), page = ui.page;
  try {
    await ui.say('long run three');
    await busy(page);
    await until(page, 'one request', () => window.__wake.asked.length === 1);
    await page.evaluate(async () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      await window.__wake.last.release();                      // the browser drops the lock of a hidden page
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await sleep(300);
    assert.equal((await wake(page)).asked, 1, 'nothing is asked while hidden');
    await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
    await until(page, 'a request after it was shown again', () => window.__wake.asked.length === 2);
    await idle(page);
    await until(page, 'the release at the end', () => window.__wake.released === 2);
  } finally { await ui.close(); }
});

test('a reply that waits for the OK of a command lets the screen go 10 minutes after the last change, and asks again when it goes on', async t => {
  if (!process.env.SLEUTEL_RUNNER_URL) { t.skip('no sandbox runner (SLEUTEL_RUNNER_URL) to test against'); return; }
  const ui = await open(app, PHONE), page = ui.page;
  try {
    await ui.ctx.addInitScript(stubWakeLock);
    await page.clock.install();
    await ui.reload();
    // The computer on, and every command asks first.
    await page.fill('#input', '/computer'); await page.press('#input', 'Enter');
    await page.waitForFunction(() => [...document.querySelectorAll('#modes .pill')].some(p => /Computer/.test(p.textContent)));
    await ui.sl(() => window.__sl.openSettingsTab('computer'));
    await page.waitForSelector('#settings[open] #sbxApprove');
    await page.selectOption('#sbxApprove', 'always');
    await page.click('#setClose');
    await page.waitForFunction(() => !document.getElementById('settings').open);
    await ui.say('run: echo waits-for-an-ok');
    const question = page.locator('.msg-assistant').last().locator('.cmd-ask');
    await question.waitFor({ timeout: 60000 });
    await busy(page);
    await until(page, 'the screen kept on while the question waits', () => window.__wake.asked.length === 1);
    assert.equal((await wake(page)).released, 0);
    // Nine minutes: still held. Ten: let go, though the reply still waits.
    await page.clock.fastForward('09:00');
    await sleep(200);
    assert.deepEqual(await wake(page), { asked: 1, released: 0 }, 'held after nine quiet minutes');
    await page.clock.fastForward('01:05');
    await until(page, 'the release after ten quiet minutes', () => window.__wake.released === 1);
    assert.equal(await page.evaluate(() => document.getElementById('thread').getAttribute('aria-busy')), 'true', 'the reply still waits');
    // Run: the reply goes on, the screen is kept on again, and let go once the reply is done.
    await question.getByRole('button', { name: 'Run', exact: true }).click();
    await until(page, 'a request when the reply went on', () => window.__wake.asked.length === 2);
    await idle(page);
    await until(page, 'the release at the end', () => window.__wake.released === 2);
  } finally { await ui.close(); }
});

test('the switch in Settings › General › On this device: off, nothing is asked; on a computer it is off until it is turned on', async () => {
  const phone = await device(PHONE), p = phone.page;
  try {
    await phone.sl(() => window.__sl.openSettingsTab('general'));
    await p.waitForSelector('#settings[open] #keepAwake');
    const row = await p.evaluate(() => { const r = document.getElementById('keepAwake').closest('.set-row'), s = r.closest('.set-section');
      return { section: s.querySelector('.set-section-title').textContent, name: r.querySelector('.set-row-name').textContent, desc: r.querySelector('.set-row-desc').textContent,
        on: document.getElementById('keepAwake').checked, disabled: document.getElementById('keepAwake').disabled }; });
    assert.deepEqual(row, { section: 'On this device', name: 'Keep the screen on while Sleutel works',
      desc: 'While a reply, its commands or a work plan are being made, the screen of this device stays on, so the browser does not stop them. It turns off as usual once they are done, or after 10 minutes without anything new.',
      on: true, disabled: false });
    const before = await phone.sl(() => JSON.stringify(window.__sl.S));
    await p.click('#keepAwake');
    assert.equal(await p.isChecked('#keepAwake'), false);
    assert.equal(await phone.sl(() => JSON.stringify(window.__sl.S)), before, 'kept in this browser only: no setting of the account changed');
    assert.deepEqual(await p.evaluate(() => Object.keys(localStorage).filter(k => /keepAwake/.test(k)).map(k => localStorage.getItem(k))), ['off']);
    await p.click('#setClose');
    await phone.say('long run four');
    await busy(p); await idle(p);
    assert.deepEqual(await wake(p), { asked: 0, released: 0 }, 'off: nothing is asked');
  } finally { await phone.close(); }
  const desk = await device({ viewport: { width: 1280, height: 900 } }), d = desk.page;
  try {
    await desk.say('long run five');
    await busy(d); await idle(d);
    assert.deepEqual(await wake(d), { asked: 0, released: 0 }, 'off on a computer by default');
    await desk.sl(() => window.__sl.openSettingsTab('general'));
    await d.waitForSelector('#settings[open] #keepAwake');
    assert.equal(await d.isChecked('#keepAwake'), false);
    await d.click('#keepAwake');
    await d.click('#setClose');
    await desk.say('long run six');
    await busy(d);
    await until(d, 'a request once it was turned on', () => window.__wake.asked.length === 1);
    await idle(d);
    await until(d, 'the release', () => window.__wake.released === 1);
  } finally { await desk.close(); }
});

test('a browser without a wake lock cannot turn the switch on, and says so', async () => {
  const ui = await device(PHONE, noWakeLock), page = ui.page;
  try {
    await ui.sl(() => window.__sl.openSettingsTab('general'));
    await page.waitForSelector('#settings[open] #keepAwake');
    assert.deepEqual(await page.evaluate(() => { const s = document.getElementById('keepAwake'); return [s.disabled, s.checked, s.closest('.set-row').querySelector('.set-row-desc').textContent]; }),
      [true, false, 'This browser cannot keep the screen on.']);
    await page.click('#setClose');
    await ui.say('long run seven');
    await busy(page); await idle(page);
    assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), [], 'no error without the wake lock');
  } finally { await ui.close(); }
});
