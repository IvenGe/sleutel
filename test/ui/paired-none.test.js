'use strict';
// A server that names no release of the Sleutel client (clients/VERSION none, as the repository has it): a chat that
// holds the key of a paired device all the same (synced from a browser of before, or imported) is read as the pages
// before paired devices read it, a computer whose environment is gone (design device-control 8: the page shows nothing
// of paired devices while clients/VERSION says none). Its pill, its line in + › Computer, the terminal and every text
// that goes to the model are those of the base page; nothing asks the server about the paired devices of the account or
// which release it names (the page of this checkout names none itself, web/app/paired/release.js). The sandbox of
// the server is played by page.route (/api/sandbox/*), so no runner is used. With a Sleutel of its own:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/paired-none.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { stack, open, done, sleep } = require('./lib');

const STATUS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'unit', 'fixtures', 'sandbox-hint-status.txt'), 'utf8'));
const DEV = 'pd-0123456789abcdef';
let app, ui, page;
const asked = [], runs = [];
before(async () => {
  app = await stack();                           // the repository's clients/VERSION: none
  ui = await open(app); page = ui.page;
  page.on('request', r => { const u = new URL(r.url()); if (/^\/api\/(paired|client)/.test(u.pathname)) asked.push(`${r.method()} ${u.pathname}`); });
  await page.route('**/api/sandbox/**', async route => {
    const what = new URL(route.request().url()).pathname.split('/').pop();
    if (what === 'status') return route.fulfill({ json: STATUS });
    if (what === 'run') { runs.push(route.request().postDataJSON()); return route.fulfill({ json: { stdout: 'from the sandbox\n', stderr: '', exit: 0, ms: 5, gen: 'g1', up: 'u1', files: [] } }); }
    return route.fulfill({ json: { ok: true } });
  });
  await ui.sl(async () => { const sl = window.__sl; sl.S.autoTitle = false; sl.S.sandbox.on = true; sl.saveSettings(); sl.renderModes(); await sl.sbxLoad(true); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const sent = () => app.model.requests.filter(r => r.stream);
const told = r => { const b = r.body, s = b.system || b.instructions || ''; return Array.isArray(s) ? s.map(x => x.text || '').join('\n') : String(s); };
const newChat = async keys => {
  await page.click('#newChat');
  await ui.sl(list => { const sl = window.__sl; for (const k of sl.computersOf(null)) sl.switchComputer(null, k, false); for (const k of list) sl.switchComputer(null, k, true); sl.renderModes(); }, keys);
};
const pills = () => page.locator('#modes .pill').evaluateAll(ps => ps.filter(p => /^(Computer|Device)/.test(p.querySelector('.pill-text').textContent))
  .map(p => ({ text: p.querySelector('.pill-text').textContent, off: p.classList.contains('is-off'), title: p.title || '' })));
const menuRows = () => page.locator('.menu > *').evaluateAll(ns => ns.map(n => n.classList.contains('menu-head') ? ['heading', n.textContent]
  : n.matches('button') ? [n.getAttribute('role'), n.getAttribute('aria-checked'), n.innerText.trim().replace(/\s*\n\s*/g, ' | ')] : null).filter(Boolean));
// + › Computer, once the page knows that the server names no release (the page of this checkout names none itself).
async function computerMenu() {
  if (await page.locator('.menu').count()) await page.keyboard.press('Escape');
  await page.click('#attach');
  const line = (await page.locator('.menu button', { hasText: 'Computer' }).first().innerText()).trim().replace(/\s*\n\s*/g, ' | ');
  await page.locator('.menu button', { hasText: 'Computer' }).first().click();
  await page.waitForFunction(() => { const b = document.querySelector('.menu button'); return !!b && b.textContent === 'Back'; }, null, { polling: 50 });
  await page.waitForFunction(() => window.__sl.releaseNow && window.__sl.releaseNow() === '', null, { timeout: 15000, polling: 50 }).catch(() => {});
  await sleep(300);
  await page.waitForFunction(() => { const m = document.querySelector('.menu'); return !!m && m.innerText.includes('\n'); }, null, { polling: 50 });
  return { line, rows: await menuRows() };
}
const GONE_LINE = ['menuitemcheckbox', 'true', 'An environment that was deleted | Its commands cannot run. Switch it off.'];
const GONE_ONE = { text: 'Computer: environment gone', off: true, title: 'The environment this chat ran in no longer exists. Pick another one in the + menu under Computer; until then no command runs.' };
const GONE_SOME = { text: 'Computer: environment gone', off: true, title: 'The environment of this computer no longer exists. Switch it off in the + menu under Computer; the other computers work as usual.' };
const DEFAULT = { text: 'Computer: Default', off: false, title: 'Sleutel can run commands in an isolated Linux sandbox' };
const SANDBOX_TOOL = /^Run a bash command in your isolated Linux sandbox and get back stdout, stderr and the exit/;

test('a chat whose only computer is a device key: the pill, the line and the texts of an environment that is gone', async () => {
  await newChat([DEV]);
  const { line, rows } = await computerMenu();
  assert.equal(line, 'Computer | Sleutel runs commands in an isolated Linux sandbox | Pick an environment');
  assert.ok(rows.some(r => JSON.stringify(r) === JSON.stringify(GONE_LINE)), JSON.stringify(rows));
  assert.doesNotMatch(JSON.stringify(rows), /paired|[Dd]evice/, 'nothing of paired devices');
  await page.keyboard.press('Escape');
  if (await page.locator('.menu').count()) await page.keyboard.press('Escape');
  assert.deepEqual(await pills(), [GONE_ONE]);
  const n = sent().length;
  await ui.say('run: echo hi');
  await ui.reply(null, 40000);
  const mine = sent().slice(n);
  assert.match((mine[0].body.tools || []).map(t => t.description).join('\n'), SANDBOX_TOOL, 'the sandbox tool');
  assert.doesNotMatch(told(mine[0]), /device|paired/i, 'the model hears nothing of a device');
  assert.deepEqual(mine[mine.length - 1].results, ['The command was not run: the sandbox environment this chat was using no longer exists in the user\'s settings. Tell the user; they can pick another environment for this chat in the Computer menu (the + button).']);
  assert.equal(runs.length, 0);
  // The terminal of the chat: as for an environment that is gone.
  await computerMenu();
  await page.locator('.menu button', { hasText: 'Terminal' }).first().click();
  await page.waitForFunction(() => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && /^The environment of this chat no longer exists\. Pick another one first\.$/.test(t.textContent); }, null, { timeout: 10000, polling: 50 });
  if (await page.locator('.menu').count()) await page.keyboard.press('Escape');
  // Switched off from its line, as an environment that is gone.
  await computerMenu();
  await page.locator('.menu button', { hasText: 'An environment that was deleted' }).first().click();
  if (await page.locator('.menu').count()) await page.keyboard.press('Escape');
  assert.deepEqual(await ui.sl(() => window.__sl.computersOf(window.__sl.current())), []);
});

test('a device key next to Default, either way round: its line and pill are those of an environment that is gone, and Default runs', async () => {
  for (const [keys, want] of [[['', DEV], [DEFAULT, GONE_SOME]], [[DEV, ''], [GONE_SOME, DEFAULT]]]) {
    await newChat(keys);
    const { rows } = await computerMenu();
    assert.ok(rows.some(r => JSON.stringify(r) === JSON.stringify(GONE_LINE)), `${JSON.stringify(keys)}: ${JSON.stringify(rows)}`);
    assert.doesNotMatch(JSON.stringify(rows), /paired|[Dd]evice/);
    await page.keyboard.press('Escape');
    if (await page.locator('.menu').count()) await page.keyboard.press('Escape');
    assert.deepEqual(await pills(), want, JSON.stringify(keys));
    const n = sent().length, ran = runs.length;
    await ui.say('run: echo hi');
    await ui.reply(null, 40000);
    const mine = sent().slice(n);
    assert.match((mine[0].body.tools || []).map(t => t.description).join('\n'), SANDBOX_TOOL);
    assert.doesNotMatch(told(mine[0]), /device|paired/i);
    assert.deepEqual(mine[mine.length - 1].results, ['exit code: 0\n--- stdout ---\nfrom the sandbox\n\n--- stderr ---\n']);
    assert.equal(runs.length, ran + 1, 'the command ran in Default');
  }
  // The page of this checkout names no release itself (web/app/paired/release.js), so it asks the server nothing: not
  // the paired devices of the account, and not which release the server names. A page of before asked neither.
  assert.deepEqual(asked, [], 'nothing asked about paired devices or the client');
});

test('Settings › Computer and a page loaded anew ask nothing either, and a device key reads as an environment that is gone at once, also where the server would not say which release it names', async () => {
  let versions = 0;
  await page.route('**/api/client/version', route => { versions++; return route.fulfill({ status: 500, json: { error: 'The server could not be reached.' } }); });
  try {
    await ui.reload();
    await ui.sl(() => window.__sl.openSettingsTab('computer'));
    await page.waitForSelector('#setSandbox section[aria-labelledby="ss-sbxEnvs"]');
    await sleep(1000);
    assert.equal(await page.locator('#ss-pairedDevices').count(), 0, 'no section');
    assert.doesNotMatch(await page.locator('#settings').innerText(), /Paired devices|Pair a device|Sleutel client/);
    await page.evaluate(() => { const d = document.getElementById('settings'); if (d && d.open) d.close(); });
    // The pill right away, before anything could have been answered: the one of a page of before.
    await newChat([DEV]);
    assert.deepEqual(await pills(), [GONE_ONE]);
    const n = sent().length;
    await ui.say('run: echo hi');
    await ui.reply(null, 40000);
    const mine = sent().slice(n);
    assert.match((mine[0].body.tools || []).map(t => t.description).join('\n'), SANDBOX_TOOL, 'the sandbox tool');
    assert.doesNotMatch(told(mine[0]), /device|paired/i, 'the model hears nothing of a device');
    assert.deepEqual(mine[mine.length - 1].results, ['The command was not run: the sandbox environment this chat was using no longer exists in the user\'s settings. Tell the user; they can pick another environment for this chat in the Computer menu (the + button).']);
    assert.equal(versions, 0, 'the release was not asked');
    assert.deepEqual(asked, [], 'nothing asked about paired devices or the client');
  } finally { await page.unroute('**/api/client/version'); }
});
