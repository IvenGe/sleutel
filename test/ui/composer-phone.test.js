'use strict';
// IMPROVE4 note 21 (ideas-1 of the review of 0cd4726): what Enter does in the message box is a choice of this device. On
// a phone (a coarse pointer) Enter makes a new line by default and Send (or Ctrl+Enter) sends; on a computer Enter sends
// as before, and Shift+Enter makes a new line everywhere. Settings › General › On this device › Enter key changes it, in
// this browser only (a key of its localStorage, never a synced setting). The keyboard of a phone is told what Enter does
// (enterkeyhint), the / list still takes Enter, and the list of shortcuts says which keys send on this device. With a
// Sleutel of its own (see lib.js), on the shared runner as the other browser tests:
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test --test-concurrency=1 test/ui/composer-phone.test.js
// Seen failing at 5a0c459: on a phone Enter sent 'a' and 'b' could not go on a line of its own (the probe ideas PROBE1 of
// the review: {"box":"","sent":1,"coarse":true,"enterkeyhint":null}).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app;
before(async () => { app = await stack(); });
after(async () => { if (app) await app.stop(); await done(); });

const PHONE = { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } };
const chats = () => app.model.requests.filter(r => r.body && r.body.stream);
const lastText = r => { const m = r.body.messages.filter(x => x.role === 'user').pop(); return typeof m.content === 'string' ? m.content : m.content.filter(b => b.type === 'text').map(b => b.text).join('\n'); };
const hint = page => page.getAttribute('#input', 'enterkeyhint');
const sentCount = page => page.locator('#thread .msg-user').count();
// The rows of the list of shortcuts (Ctrl+/) as 'words: keys', for the rows named.
async function shortcutRows(page, names) {
  await page.focus('#input'); await page.keyboard.press('Control+/');
  await page.waitForSelector('#panel[open] .kbd-list .kbd-keys');
  const all = await page.$$eval('#panel .kbd-list > *', ns => ns.map(n => n.textContent));
  const rows = {};
  for (let i = 0; i < all.length; i += 2) rows[all[i + 1]] = all[i];
  await page.click('#pnClose');
  return Object.fromEntries(names.map(n => [n, rows[n]]));
}

test('on a phone Enter makes a new line, Send and Ctrl+Enter send, and the keyboard is told so', async () => {
  const ui = await open(app, PHONE), page = ui.page;
  try {
    await page.tap('#input');
    await page.keyboard.type('a'); await page.keyboard.press('Enter'); await page.keyboard.type('b');
    await sleep(500);
    assert.deepEqual({ box: await page.inputValue('#input'), sent: await sentCount(page) }, { box: 'a\nb', sent: 0 }, 'a new line, and nothing was sent');
    assert.equal(await hint(page), 'enter', 'the Enter key of the keyboard is a new line');
    const before = chats().length;
    await page.fill('#input', 'say: a\nb');
    await page.tap('#send');
    await ui.reply(/a/);
    assert.equal(chats().length, before + 1, 'one message');
    assert.equal(lastText(chats().pop()), 'say: a\nb');
    // Ctrl+Enter sends on a phone too (a keyboard on a tablet).
    await page.fill('#input', 'say: with Ctrl and Enter');
    await page.press('#input', 'Control+Enter');
    await ui.reply(/with Ctrl and Enter/);
    assert.equal(await page.inputValue('#input'), '');
    // The / list keeps its Enter: it picks the line that is chosen.
    await page.fill('#input', '/');
    await page.waitForSelector('#slash:not([hidden])');
    await page.press('#input', 'ArrowDown'); await page.press('#input', 'Enter');
    await page.waitForFunction(() => document.getElementById('slash').hidden);
    assert.ok(!(await page.inputValue('#input')).startsWith('/\n'), 'Enter picked a line, it made no new line');
    await page.keyboard.press('Escape');
    assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await ui.close(); }
});

test('Settings › General › On this device › Enter key › Sends the message: Enter sends on this phone, also after a reload, and nothing is synced', async () => {
  const ui = await open(app, PHONE), page = ui.page;
  try {
    await ui.sl(() => window.__sl.openSettingsTab('general'));
    await page.waitForSelector('#settings[open] #enterKey');
    const section = await page.evaluate(() => { const s = document.getElementById('enterKey').closest('.set-section');
      return [s.querySelector('.set-section-title').textContent, s.querySelector('.set-section-desc').textContent]; });
    assert.deepEqual(section, ['On this device', 'Kept in this browser only.']);
    const row = await page.evaluate(() => { const r = document.getElementById('enterKey').closest('.set-row');
      return [r.querySelector('.set-row-name').textContent, r.querySelector('.set-row-desc').textContent, [...document.querySelectorAll('#enterKey option')].map(o => o.textContent), document.getElementById('enterKey').value]; });
    assert.deepEqual(row, ['Enter key', 'What Enter does in the message box. Shift+Enter always makes a new line, and Ctrl+Enter always sends.', ['Sends the message', 'Makes a new line'], 'newline']);
    // The section stands after Replies.
    assert.deepEqual(await page.$$eval('#sec-general .set-section-title', hs => hs.map(h => h.textContent)).then(hs => hs.slice(hs.indexOf('Replies'), hs.indexOf('Replies') + 2)), ['Replies', 'On this device']);
    const settingsBefore = await ui.sl(() => JSON.stringify(window.__sl.S));
    await page.selectOption('#enterKey', 'send');
    await page.click('#setClose');
    await page.waitForFunction(() => !document.getElementById('settings').open);
    // Kept in this browser only: the settings every device shares did not change.
    assert.equal(await ui.sl(() => JSON.stringify(window.__sl.S)), settingsBefore, 'no setting of the account changed');
    assert.equal(await hint(page), 'send');
    await page.fill('#input', 'say: Enter sends now');
    await page.press('#input', 'Enter');
    await ui.reply(/Enter sends now/);
    assert.equal(await page.inputValue('#input'), '');
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(k => /enterKey/.test(k)).map(k => localStorage.getItem(k))), ['send']);
    await ui.reload();
    assert.equal(await hint(page), 'send', 'after a reload too');
    await page.fill('#input', 'say: still sends');
    await page.press('#input', 'Enter');
    await ui.reply(/still sends/);
    // Shift+Enter still makes a new line.
    await page.fill('#input', 'one'); await page.press('#input', 'Shift+Enter'); await page.keyboard.type('two');
    assert.equal(await page.inputValue('#input'), 'one\ntwo');
    await page.fill('#input', '');
    // Another device of the same person keeps its own default.
    const other = await open(app, PHONE);
    try { assert.equal(await hint(other.page), 'enter', 'the choice stayed in the browser it was made in'); } finally { await other.close(); }
    assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await ui.close(); }
});

test('on a computer Enter sends and Shift+Enter makes a new line, as before', async () => {
  const ui = await open(app, { viewport: { width: 1280, height: 900 } }), page = ui.page;
  try {
    assert.equal(await hint(page), 'send');
    await page.fill('#input', 'one'); await page.press('#input', 'Shift+Enter'); await page.keyboard.type('two');
    assert.equal(await page.inputValue('#input'), 'one\ntwo');
    await page.fill('#input', 'say: sent with Enter');
    await page.press('#input', 'Enter');
    await ui.reply(/sent with Enter/);
    await ui.sl(() => window.__sl.openSettingsTab('general'));
    await page.waitForSelector('#settings[open] #enterKey');
    assert.equal(await page.inputValue('#enterKey'), 'send');
    await page.click('#setClose');
  } finally { await ui.close(); }
});

test('the list of shortcuts says which keys send and which make a new line on this device, and how to paste a long text into the box', async () => {
  const PASTE = 'Paste a long text into the message box instead of as an attachment';
  const desk = await open(app, { viewport: { width: 1280, height: 900 } });
  try {
    assert.deepEqual(await shortcutRows(desk.page, ['Send', 'New line', PASTE]), { Send: 'Enter or Ctrl+Enter', 'New line': 'Shift+Enter', [PASTE]: 'Ctrl+Shift+V' });
  } finally { await desk.close(); }
  const phone = await open(app, PHONE);
  try {
    assert.deepEqual(await shortcutRows(phone.page, ['Send', 'New line', PASTE]), { Send: 'Ctrl+Enter', 'New line': 'Enter or Shift+Enter', [PASTE]: 'Ctrl+Shift+V' });
  } finally { await phone.close(); }
});

// Fix round of IMPROVE4 step 7 (the check of the step, probe p1 A): the choices of this device are kept in this browser
// only, so one changed while the Sleutel server cannot be reached is said to be saved, never that it syncs once the server
// can be reached; a setting of the account still says so. Todo until the line of the merge in ui/settings-save.js
// paintFoot (a setting marked local, as ui/composer.js ENTER_KEY and features/awake.js AWAKE are) is in. Seen failing:
// 'Saved on this device. It syncs when your server can be reached.' for both rows.
test('a choice of this device changed while the server cannot be reached is saved, and not said to sync later', { todo: 'the merge line of ui/settings-save.js paintFoot (linesForMerge of the fix round of IMPROVE4 step 7)' }, async () => {
  const ui = await open(app, { viewport: { width: 1280, height: 900 } }), page = ui.page;
  const foot = want => page.waitForFunction(w => document.getElementById('setFootNote').textContent === w, want, { timeout: 5000 })
    .catch(async () => assert.equal(await page.textContent('#setFootNote'), want));
  try {
    await ui.sl(() => window.__sl.openSettingsTab('general'));
    await page.waitForSelector('#settings[open] #enterKey');
    await ui.ctx.setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    await page.selectOption('#enterKey', 'newline');
    await foot('Saved: Enter key');
    await page.click('#keepAwake');
    await foot('Saved: Keep the screen on while Sleutel works');
    await page.click('#fFiles');                              // a setting of the account: it waits on this device
    await foot('Saved on this device. It syncs when your server can be reached.');
    await page.click('#fFiles');
  } finally { await ui.ctx.setOffline(false); await ui.close(); }
});

// Fix round of IMPROVE4 step 7 (the check of the step, probe p1 F): the box in which a question is edited does with
// Enter what the message box does on this device: on a phone Enter makes a new line there too, and Ctrl+Enter or its
// button sends the edit (a new version of the question and a new reply). Todo until the line of the merge in
// ui/versions.js (Enter sends only when enterSends(), or with Ctrl or Cmd) is in. Seen failing: Enter sent the
// half-written edit at once ({editBoxStill:0, sentAfterEnter:1}).
test('on a phone Enter makes a new line in the box of an edited question too, and Ctrl+Enter sends the edit', { todo: 'the merge line of ui/versions.js (linesForMerge of the fix round of IMPROVE4 step 7)' }, async () => {
  const ui = await open(app, PHONE), page = ui.page;
  try {
    await ui.say('say: the answer to edit');
    await ui.reply(/answer to edit/);
    const q = page.locator('#thread .msg-user').last();
    await q.tap();
    await q.getByRole('button', { name: 'Edit message' }).tap();
    const box = '#thread .edit-box textarea';
    await page.waitForSelector(box);
    await page.fill(box, 'say: first line');
    const before = chats().length;
    await page.press(box, 'Enter'); await page.keyboard.type('second line');
    await sleep(800);
    const text = await page.evaluate(s => { const b = document.querySelector(s); return b ? b.value : null; }, box);
    assert.deepEqual({ still: await page.locator(box).count(), sent: chats().length - before, text },
      { still: 1, sent: 0, text: 'say: first line\nsecond line' }, 'a new line, and nothing was sent');
    await page.press(box, 'Control+Enter');
    await ui.reply(/first line/);
    assert.equal(chats().length, before + 1, 'Ctrl+Enter sent the edit');
    assert.equal(lastText(chats().pop()), 'say: first line\nsecond line');
    assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await ui.close(); }
});

// Fix round of IMPROVE4 step 7 (the check of the step, finding 6): the change request of the canvas does with Enter what
// the message box does on this device: on a phone Enter makes a new line, and Ctrl+Enter or Apply change asks for the
// change (a request to the model). Todo until the line of the merge in features/canvas.js (Enter asks only when
// enterSends(), or with Ctrl or Cmd) is in, with its change of test/ui/canvas-live.test.js (its phone test sends with
// Ctrl+Enter). Seen failing: Enter asked for the change at once.
const sysOf = b => typeof b.system === 'string' ? b.system : Array.isArray(b.system) ? b.system.map(x => (x && x.text) || '').join('\n')
  : ((b.messages || []).find(m => m.role === 'system') || {}).content || b.instructions || '';
const canvasAsks = () => app.model.requests.filter(r => r.body && /^You edit a /.test(sysOf(r.body))).length;
test('on a phone Enter makes a new line in the change request of the canvas, and Ctrl+Enter asks for the change', { todo: 'the merge line of features/canvas.js (linesForMerge of the fix round of IMPROVE4 step 7)' }, async () => {
  const ui = await open(app, PHONE), page = ui.page;
  try {
    await ui.say('say: a chat with a canvas'); await ui.reply(/a chat with a canvas/);
    await ui.sl(() => { const sl = window.__sl, c = sl.current();
      c.canvas = { title: 'notes.md', kind: 'doc', lang: '', file: '', open: true, vi: 0, versions: [{ text: 'Trees grow slowly.', at: Date.now(), note: 'Start' }] };
      sl.saveChats(); sl.renderAll(); });
    const ask = '#canvas [aria-label="Change request"]';
    await page.waitForSelector(ask);
    const before = canvasAsks();
    await page.fill(ask, 'Make it shorter');
    await page.press(ask, 'Enter'); await page.keyboard.type('and warmer');
    await sleep(800);
    assert.deepEqual({ asked: canvasAsks() - before, text: await page.inputValue(ask) }, { asked: 0, text: 'Make it shorter\nand warmer' }, 'a new line, and nothing was asked');
    await page.press(ask, 'Control+Enter');
    await page.waitForFunction(() => { const b = document.querySelector('#canvas .cv-foot button'); return b && b.getAttribute('aria-label') === 'Apply change'; }, null, { timeout: 30000 });
    assert.equal(canvasAsks() - before, 1, 'Ctrl+Enter asked for the change');
    assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await ui.close(); }
});
