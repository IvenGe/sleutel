'use strict';
// The sandbox computer, from the page down to a real container. These tests need a sandbox runner:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:8788 SLEUTEL_RUNNER_TOKEN=... node --test test/ui/sandbox.test.js
// Without those two settings they are skipped.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

const skip = process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner (SLEUTEL_RUNNER_URL) to test against';
let app, ui;
before(async () => { if (skip) return; app = await stack(); ui = await open(app); });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

test('the computer is switched on from the + menu and runs a command', { skip }, async () => {
  await ui.page.click('#attach'); await ui.page.waitForSelector('.menu');
  await ui.page.click('.menu button:has-text("Computer")'); await ui.page.waitForSelector('.menu-head');
  await ui.page.click('.menu button:has-text("Default")');
  assert.match(await ui.page.locator('#modes').innerText(), /Computer/);
  await ui.say('run: echo hello-from-the-test > /workspace/out/hi.txt; echo written; id -u');
  const text = await ui.reply(/Result:/, 180000);
  assert.match(text, /written/);
  assert.doesNotMatch(text, /Result:[\s\S]*\b0\b\s*$/, 'commands do not run as root');
});

test('a file the command made can be downloaded', { skip }, async () => {
  const [dl] = await Promise.all([ui.page.waitForEvent('download', { timeout: 20000 }), ui.page.click('.sbx-files button')]);
  assert.equal(dl.suggestedFilename(), 'hi.txt');
  assert.equal(require('fs').readFileSync(await dl.path(), 'utf8'), 'hello-from-the-test\n');
});

test('the page logged no errors', { skip }, () => { assert.deepEqual(ui.errors, []); });

/* ---- the terminal of a chat (after the test of the page's errors: these requests fail on purpose) ---- */
const NGINX = '<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>';
const TERM_IN = '#panel .term-in input';
// The terminal of the open chat, in its sandbox of the default environment.
async function chatTerminal() {
  await ui.sl(() => { const sl = window.__sl; sl.S.sandbox.on = true; sl.S.sandbox.env = ''; sl.saveSettings(); sl.openTerminal(null, sl.current()); });
  await ui.page.waitForSelector(TERM_IN);
}
// Types a command, waits until it ended (Run is back), and gives what the terminal printed after its '$ ' line (shown:
// that line as the terminal shows it, when a saved secret in it is hidden).
async function typeIn(command, shown = command) {
  const head = `$ ${shown}\n`;
  await ui.page.fill(TERM_IN, command); await ui.page.press(TERM_IN, 'Enter');
  await ui.page.waitForFunction(h => { const t = document.querySelector('#pnBody .term-out').textContent, b = document.querySelector('#panel .term-in button');
    return t.includes(h) && b.textContent === 'Run' && !document.querySelector('#panel .term-state').textContent; }, head, { timeout: 120000, polling: 100 });
  return ui.page.evaluate(h => { const t = document.querySelector('#pnBody .term-out').textContent; return t.slice(t.lastIndexOf(h) + h.length); }, head);
}
const closePanel = () => ui.page.evaluate(() => { const d = document.getElementById('panel'); if (d.open) d.close(); });

// IMPROVE2 note 10 (errors-4): what the terminal says when the Sleutel server cannot be reached, never the browser's
// 'Failed to fetch' or 'HTTP 502': an answer lost to a broken connection or to a page of nginx may have run.
test('the terminal says the answer of the sandbox was lost, or that the Sleutel server could not be reached', { skip }, async () => {
  const page = ui.page;
  await chatTerminal();
  try {
    // The request reaches the sandbox, which runs the command; the browser hears only that the connection was reset.
    await page.route('**/api/sandbox/run', async r => { await r.fetch(); await r.abort('connectionreset'); });
    assert.equal(await typeIn('touch /workspace/one'), '[Sleutel lost the answer of the sandbox (the connection to the Sleutel server broke), so this command may have run]\n');
    await page.unroute('**/api/sandbox/run');
    await page.route('**/api/sandbox/run', r => r.fulfill({ status: 502, contentType: 'text/html', body: NGINX }));
    assert.equal(await typeIn('touch /workspace/two'), '[Sleutel lost the answer of the sandbox (the Sleutel server answered 502 instead), so this command may have run]\n');
    await page.unroute('**/api/sandbox/run');
    // Offline when it went: nothing left the device. Changed on purpose by IMPROVE4 (note 18, recent-5): in the words of
    // the sandbox's places (sandbox/api.js sbxWords), which say the device is offline.
    await ui.ctx.setOffline(true);
    assert.equal(await typeIn('touch /workspace/three'), '[This device is offline. Try again once it is back online.]\n');
    await ui.ctx.setOffline(false);
    assert.doesNotMatch(await page.textContent('#pnBody .term-out'), /Failed to fetch|HTTP \d+/);
    // And with the server there again, it runs.
    assert.equal(await typeIn('echo back'), 'back\n');
  } finally { await ui.ctx.setOffline(false); await page.unroute('**/api/sandbox/run').catch(() => {}); await closePanel(); }
});

// IMPROVE2 note 11 (ideas-6): Ask about this under the output of the terminal of a chat puts the last command and what
// the terminal printed for it in the message box, as a console block after what was typed there; nothing is sent.
const askButton = () => ui.page.locator('#panel button', { hasText: /^Ask about this$/ });
async function askAboutIt() {
  await askButton().click();
  await ui.page.waitForFunction(() => !document.getElementById('panel').open, null, { polling: 50 });
  return ui.page.inputValue('#input');
}
const focusAtEnd = () => ui.page.evaluate(() => { const i = document.getElementById('input'); return document.activeElement === i && i.selectionStart === i.value.length && i.selectionEnd === i.value.length; });
test('Ask about this puts the command of the terminal of a chat and what it printed in the message box, after what was typed', { skip }, async () => {
  const page = ui.page;
  await closePanel();                                          // a test before that failed may have left it open
  await page.click('#newChat');
  await ui.say('say: a chat to ask about a command'); await ui.reply();
  await page.fill('#input', 'Why does it end like this?');
  await chatTerminal();
  assert.equal(await askButton().isVisible(), false, 'not before the first command');
  // While a command runs the button is hidden.
  await page.fill(TERM_IN, 'sleep 1; echo slow'); await page.press(TERM_IN, 'Enter');
  await page.waitForFunction(() => document.querySelector('#panel .term-in button').textContent === 'Stop', null, { polling: 20 });
  assert.equal(await askButton().isVisible(), false, 'not while a command runs');
  await page.waitForFunction(() => document.querySelector('#panel .term-in button').textContent === 'Run', null, { timeout: 120000, polling: 50 });
  await askButton().waitFor();
  assert.equal(await typeIn('echo hi; exit 3'), 'hi\n[exit code 3]\n');
  const requests = app.model.requests.length;
  const value = await askAboutIt();
  assert.equal(value, 'Why does it end like this?\n\nI ran this in the terminal of this chat, and it ended with exit code 3:\n\n```console\n$ echo hi; exit 3\nhi\n[exit code 3]\n```\n\n');
  assert.equal(await focusAtEnd(), true, 'the focus in the message box, at its end');
  await new Promise(r => setTimeout(r, 300));
  assert.equal(app.model.requests.length, requests, 'nothing went to the model');
  // An output of 9,000 characters goes as its last 6,000.
  await page.fill('#input', '');
  await chatTerminal();
  const long = "printf 'a%.0s' $(seq 1 8999); echo";
  assert.equal((await typeIn(long)).length, 9000);
  assert.equal(await askAboutIt(), 'I ran this in the terminal of this chat:\n\n```console\n$ ' + long + '\n[the first 3,000 characters are left out]\n' + 'a'.repeat(5999) + '\n```\n\n');
  // A printed run of backticks gets a longer fence.
  await page.fill('#input', '');
  await chatTerminal();
  assert.equal(await typeIn("printf '````x\\n'"), '````x\n');
  assert.equal(await askAboutIt(), 'I ran this in the terminal of this chat:\n\n`````console\n$ printf \'````x\\n\'\n````x\n`````\n\n');
  await page.fill('#input', '');
});

test('Ask about this adds nothing to the chat, and the terminal of an environment without a chat has no such button', { skip }, async () => {
  await closePanel();                                          // a test before that failed may have left it open
  const page = ui.page, before = await ui.sl(() => window.__sl.current().messages.length), requests = app.model.requests.length;
  await chatTerminal();
  await typeIn('echo nothing goes');
  await askAboutIt();
  await new Promise(r => setTimeout(r, 300));
  assert.equal(await ui.sl(() => window.__sl.current().messages.length), before, 'nothing is added to the chat');
  assert.equal(app.model.requests.length, requests, 'nothing went to the model');
  await page.fill('#input', '');
  // The terminal of an environment opened from Settings: a sandbox of its own, with no chat to ask in.
  await ui.sl(() => window.__sl.openTerminal(null));
  await page.waitForSelector(TERM_IN);
  assert.equal(await typeIn('echo alone'), 'alone\n');
  assert.equal(await askButton().count(), 0);
  await closePanel();
});

test('in a private chat Ask about this puts the text in that chat\'s box, and no draft of it is kept', { skip }, async () => {
  const page = ui.page;
  await closePanel();                                          // a test before that failed may have left it open
  await page.click('#newChat');
  await page.click('#privBtn');
  await ui.say('say: a private chat'); await ui.reply();
  assert.equal(await ui.sl(() => !!window.__sl.current().private), true);
  const id = await ui.sl(() => window.__sl.current().id);
  await chatTerminal();
  await typeIn('echo private words');
  const value = await askAboutIt();
  assert.match(value, /^I ran this in the terminal of this chat:\n\n```console\n\$ echo private words\nprivate words\n```\n\n$/);
  assert.equal(await ui.sl(() => window.__sl.current().id), id, 'the private chat is still the open one');
  await new Promise(r => setTimeout(r, 1200));                 // a draft would be written 400 ms after the last change
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some(k => /drafts/.test(k) && localStorage.getItem(k).includes('private words'))), false, 'no draft');
  await page.fill('#input', '');
  await page.click('#newChat');
});

// Saved secrets exist only with encryption on (core/passwords.js canKeep): this test turns it on, so it comes last.
test('a saved secret the command printed goes into the message box as the terminal shows it', { skip }, async () => {
  await closePanel();                                          // a test before that failed may have left it open
  const page = ui.page, TOKEN = ['zq', 'term', 'ask', 'token', '5521'].join('-'), PASS = 'correct horse battery staple';
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await page.click('#lockRow button.btn-primary');
  await page.fill('#ed-p1', PASS); await page.fill('#ed-p2', PASS);
  await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on', null, { timeout: 30000 });
  await page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  await page.waitForFunction(() => !document.querySelector('dialog[open]'), null, { timeout: 10000 });
  await ui.sl(async v => { const P = await import('/app/core/passwords.js'); if (!P.putItems([{ kind: 'secret', name: 'TERM_TOKEN', pass: v, env: '*' }])) throw new Error('not kept'); }, TOKEN);
  await page.click('#newChat');
  await ui.say('say: a chat with a secret'); await ui.reply();
  await chatTerminal();
  assert.equal(await typeIn(`echo deploy ${TOKEN}`, 'echo deploy [secret TERM_TOKEN]'), 'deploy [secret TERM_TOKEN]\n');
  const value = await askAboutIt();
  assert.equal(value, 'I ran this in the terminal of this chat:\n\n```console\n$ echo deploy [secret TERM_TOKEN]\ndeploy [secret TERM_TOKEN]\n```\n\n');
  assert.equal(value.includes(TOKEN), false);
  await page.fill('#input', '');
});

// Ask about this never says 'I ran this' of a command the page knows did not run in the sandbox: one that could not be
// sent (offline), and one the setup of the environment stopped before it. Those read 'I tried to run this'.
test('Ask about this says I tried to run this for a command that was not sent or not run', { skip }, async () => {
  const page = ui.page;
  await closePanel();                                          // a test before that failed may have left it open
  await page.click('#newChat');
  await ui.say('say: a chat to ask about a command that did not run'); await ui.reply();
  await chatTerminal();
  try {
    // Changed on purpose by IMPROVE4 (note 18, recent-5): the offline line in the words of sandbox/api.js sbxWords.
    const OFFLINE = '[This device is offline. Try again once it is back online.]\n';
    await ui.ctx.setOffline(true);
    assert.equal(await typeIn('touch /workspace/offline'), OFFLINE);
    await ui.ctx.setOffline(false);
    assert.equal(await askAboutIt(), 'I tried to run this in the terminal of this chat:\n\n```console\n$ touch /workspace/offline\n' + OFFLINE + '```\n\n');
    await page.fill('#input', '');
    // The setup script of the environment stopped: the command was not run.
    await page.route('**/api/sandbox/run', r => r.fulfill({ json: { setup: 'failed', step: 'setup', code: 2, log: 'npm ERR! missing script\n' } }));
    await chatTerminal();
    assert.equal(await typeIn('npm test'), 'npm ERR! missing script\n[the setup script stopped with exit code 2; the command was not run, your next one will be]\n');
    assert.equal(await askAboutIt(), 'I tried to run this in the terminal of this chat:\n\n```console\n$ npm test\nnpm ERR! missing script\n[the setup script stopped with exit code 2; the command was not run, your next one will be]\n```\n\n');
    await page.fill('#input', '');
  } finally { await ui.ctx.setOffline(false); await page.unroute('**/api/sandbox/run').catch(() => {}); await closePanel(); }
});

// IMPROVE3 note 10 (recent-1): a sign-in to this site that ran out answers the page's requests with a redirect to the
// sign-in page of Cloudflare Access, which the page does not follow: the command never reached the Sleutel server. The
// terminal says to sign in again in another tab (a reload would close it), never that the command may have run, and Ask
// about this says it was tried.
const SIGN_IN = { status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login?redirect_url=%2Fapi%2Fsandbox%2Frun' }, body: '' };
test('the terminal of a chat signed out of this site says to sign in again in another tab, never that the command may have run', { skip }, async () => {
  const page = ui.page, SIGNED = '[You are signed out of this site. Open this site in another tab to sign in again.]\n';
  await closePanel();                                          // a test before that failed may have left it open
  await page.click('#newChat');
  await ui.say('say: a chat for a terminal signed out'); await ui.reply();
  await chatTerminal();
  let asked = 0;
  try {
    await page.route('**/api/sandbox/run', r => { asked++; return r.fulfill(SIGN_IN); });
    assert.equal(await typeIn('touch /workspace/signed-out'), SIGNED);
    assert.equal(asked, 1, 'one request, not asked again');
    assert.doesNotMatch(await page.textContent('#pnBody .term-out'), /may have run|could not be reached/);
    assert.equal(await askAboutIt(), 'I tried to run this in the terminal of this chat:\n\n```console\n$ touch /workspace/signed-out\n' + SIGNED + '```\n\n');
    await page.fill('#input', '');
  } finally { await page.unroute('**/api/sandbox/run').catch(() => {}); await closePanel(); }
});

// IMPROVE3 note 13 (c1): on a server that names a release of the Sleutel client, + › Computer is drawn again the first
// time after a load, once the list of paired devices is in. Esc there goes back to the + menu, on its Computer line, as
// it does the second time and in every other menu of the + menu (IMPROVE1 note 14). A Sleutel of its own, which names a
// release; it needs no sandbox runner.
test('Esc in + › Computer goes back to the + menu, also the first time after a load on a server that names a client release', async () => {
  const own = await stack({ clientVersion: '0.9.0' }), tab = await open(own), page = tab.page;
  const state = () => page.evaluate(() => {
    const m = document.querySelectorAll('.menu'), a = document.activeElement, line = a && a.closest('.menu') ? a : null;
    return { menus: m.length, plus: !!m[0] && [...m[0].querySelectorAll(':scope > button')].some(b => /^Add files or photos/.test(b.textContent)),
      focus: line ? ((line.querySelector('span') || line).firstChild || {}).textContent : a.id || a.tagName };
  });
  const openComputer = async () => {
    await page.click('#attach'); await page.waitForSelector('.menu');
    await page.locator('.menu button', { hasText: /^Computer/ }).first().click();
    await page.waitForFunction(() => [...document.querySelectorAll('.menu button')].some(b => /Pair a device/.test(b.textContent)), null, { timeout: 15000 });
    await new Promise(r => setTimeout(r, 300));
  };
  try {
    await page.reload(); await tab.ready();
    assert.equal(await page.evaluate(async () => (await import('/app/paired/registry.js')).releaseNow()), null, 'a fresh load: the release is not known yet');
    for (const time of ['the first time', 'the second time']) {
      await openComputer();
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelectorAll('.menu').length <= 1, null, { timeout: 5000 });
      assert.deepEqual(await state(), { menus: 1, plus: true, focus: 'Computer' }, time);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.menu'), null, { timeout: 5000 });
    }
  } finally { await tab.close(); await own.stop(); }
});

// IMPROVE4 note 18 (recent-5): a command of the terminal of a chat that the API refused with its bare 'Server error' (or
// a page in its place) prints the words of the Sleutel server (sandbox/api.js sbxWords), as the steps of a reply do; a
// refusal in a sentence of its own keeps that sentence. Seen failing before the cure: '[Server error]' (the probe
// verify1/v4-sandbox r5 of the review of 0cd4726).
test('a command of the terminal that the server refused in no words of its own prints what went wrong in the words of the Sleutel server', { skip }, async () => {
  const page = ui.page;
  await closePanel();
  await page.click('#newChat');
  await ui.say('say: a chat for a terminal the server refuses'); await ui.reply();
  await chatTerminal();
  try {
    await page.route('**/api/sandbox/run', r => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Server error' }) }));
    assert.equal(await typeIn('touch /workspace/bare'), '[The Sleutel server did not answer properly (error 500). Try again in a moment.]\n');
    await page.unroute('**/api/sandbox/run');
    await page.route('**/api/sandbox/run', r => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'The command is too long for the sandbox.' }) }));
    assert.equal(await typeIn('touch /workspace/said'), '[The command is too long for the sandbox.]\n');
    await page.unroute('**/api/sandbox/run');
    assert.equal(await typeIn('echo back'), 'back\n');
  } finally { await page.unroute('**/api/sandbox/run').catch(() => {}); await closePanel(); }
});
