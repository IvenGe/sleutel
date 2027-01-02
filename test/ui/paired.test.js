'use strict';
// Settings › Computer › Paired devices, and pairing a device from the page (web/app/paired/; design device-control
// 1.2, 1.3, 1.11 to 1.13, build step P2). The devices are pretend Sleutel clients (test/helpers/fake-device.js) that
// speak the client protocol to this file's API through the page server, at the address the page shows, as a real client
// does. What the server says of the client is played by the page server (lib.js clientVersion): nothing of paired
// devices shows while it names no release. The API reads its time from a clock this file moves forward (a code that
// expires, a device that goes offline). With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/paired.test.js
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { stack, open, done, sleep } = require('./lib');
const { fakeDevice } = require('../helpers/fake-device');

// The API's clock: the real time and a shift that the file holds, which only grows. Unlike a clock that is set (api-proc
// makeClock), it keeps going, so that sync, nonces and long polls work as they do on a server.
const AHEAD = `'use strict';
const fs = require('fs'), Real = Date, file = process.env.SLEUTEL_TEST_CLOCK;
const now = () => { let s = 0; try { s = +fs.readFileSync(file, 'utf8') || 0; } catch {} return Real.now() + s; };
globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(now()); } static now() { return now(); } };
`;
function aheadClock(dir) {
  const file = path.join(dir, 'ahead'), script = path.join(dir, 'ahead.js');
  fs.writeFileSync(script, AHEAD);
  let shift = 0;
  return { file, script, ahead(ms) { shift += ms; fs.writeFileSync(file + '.new', String(shift)); fs.renameSync(file + '.new', file); } };
}

let app, ui, page, clock, dir;
const devices = [], toPaired = [];
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-paired-ui-'));
  clock = aheadClock(dir);
  app = await stack({ clock });                  // the repository's clients/VERSION: none
  ui = await open(app); page = ui.page;
  page.on('request', r => { const u = new URL(r.url()); if (/^\/api\/(paired|client)/.test(u.pathname)) toPaired.push(`${r.method()} ${u.pathname}`); });
});
after(async () => {
  for (const d of devices) await d.stop().catch(() => {});
  if (ui) await ui.close(); if (app) await app.stop(); await done();
  fs.rmSync(dir, { recursive: true, force: true });
});
// A test that failed halfway leaves nothing open for the next one.
beforeEach(async () => {
  if (page) await page.evaluate(() => {
    if (document.getElementById('confirm').open) document.getElementById('cfNo').click();
    for (const id of ['pairDlg', 'editor', 'panel', 'settings']) { const d = document.getElementById(id); if (d && d.open) d.close(); }
  });
});

// The API as the page has it (DEV_EMAIL: this file's account).
async function api(method, route, body) {
  const r = await fetch(`http://127.0.0.1:${app.apiPort}/api${route}`, { method, headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}
const listed = async () => (await api('GET', '/paired')).json;
const deviceNamed = async name => (await listed()).devices.find(d => d.name === name);
// A pretend client at the page's address; stopped when the file is done.
function device(opts) { const d = fakeDevice({ url: app.url, ...opts }); devices.push(d); return d; }
// A device paired without the dialog (a code, the client uses it, the page confirms), polling with its report.
async function pairedDevice(opts) {
  const d = device(opts), code = (await api('POST', '/paired/code', {})).json.code;
  assert.equal((await d.pair(code)).status, 200);
  assert.equal((await api('POST', '/paired/confirm', { id: d.id })).status, 200);
  d.start();
  await until(async () => (await listed()).devices.some(x => x.id === d.id && x.online), `${opts.name} online`);
  return d;
}
async function until(fn, what, ms = 15000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(50); }
}

const button = (name, within = page) => within.getByRole('button', { name, exact: true });
const lines = t => t.trim().replace(/\s*\n\s*/g, ' | ');
const toast = re => page.waitForFunction(([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test(t.textContent); }, [re.source, re.flags], { timeout: 10000, polling: 50 });
const focusId = () => page.evaluate(() => { const a = document.activeElement; return !a || a === document.body ? 'nothing' : a.id || a.getAttribute('aria-label') || a.textContent; });
// The name of what has the focus, as a screen reader says it: the ⋯ of a row is 'Options for <name>'.
// What a screen reader says with the control after its name: the text of what its aria-describedby names.
const described = sel => page.evaluate(q => { const n = document.querySelector(q), ids = ((n && n.getAttribute('aria-describedby')) || '').split(/\s+/).filter(Boolean);
  return ids.map(id => (document.getElementById(id) || {}).textContent || '').join(' ').replace(/\s+/g, ' ').trim(); }, sel);
const focusName = () => page.evaluate(() => { const a = document.activeElement; return !a || a === document.body ? 'nothing' : a.getAttribute('aria-label') || a.textContent.trim(); });
const section = () => page.locator('#setSandbox section[aria-labelledby="ss-pairedDevices"]');
const rowOf = name => section().locator('.pn-row', { has: page.locator('.pn-main > b', { hasText: new RegExp(`^${name}$`) }) });
const detailOf = async name => (await rowOf(name).locator('.pn-main > span').innerText()).split('\n').map(s => s.trim()).filter(Boolean);
// Settings › Computer opened anew, once its Paired devices section shows the devices the server lists.
async function computer() {
  await page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
  await ui.sl(() => window.__sl.openSettingsTab('computer'));
  await page.waitForFunction(() => { const s = document.querySelector('#setSandbox section[aria-labelledby="ss-pairedDevices"]'); return !!s && !s.querySelector('[aria-busy="true"]') && !/Loading…/.test(s.innerText); }, null, { timeout: 20000, polling: 50 });
}
const dialog = () => page.locator('#pairDlg');
const dialogText = async () => lines(await page.locator('#pairDlg .dlg-body').innerText());
async function openPair() {
  await button('Pair a device…', section()).click();
  await page.waitForFunction(() => { const d = document.getElementById('pairDlg'); return d && d.open && !!document.getElementById('pairCode'); }, null, { timeout: 10000, polling: 50 });
  return (await page.locator('#pairCode').innerText()).trim();
}
async function options(name) {
  await button('Options for ' + name, section()).click();
  const got = await page.locator('.menu [role^=menuitem]').allInnerTexts();
  await page.keyboard.press('Escape');
  return got.map(s => s.trim());
}
async function option(name, line) { await button('Options for ' + name, section()).click(); await page.getByRole('menuitem', { name: line, exact: true }).click(); }

test('with clients/VERSION none, Settings › Computer shows no Paired devices', async () => {
  await ui.sl(() => window.__sl.openSettingsTab('computer'));
  await page.waitForSelector('#setSandbox section[aria-labelledby="ss-sbxEnvs"]');
  await sleep(1000);
  assert.equal(await page.locator('#ss-pairedDevices').count(), 0, 'no section');
  assert.doesNotMatch(await page.locator('#settings').innerText(), /Paired devices|Pair a device|Sleutel client/, 'not in the page, not in its index');
  // The page of this checkout names no release (web/app/paired/release.js), so it asks the server nothing, as a page
  // of before: not the paired devices of the account, not which release the server names.
  assert.deepEqual(toPaired, [], 'nothing asked about paired devices or the client');
  // The server names a release from now on, and so does its page (the page server plays both): the page learns it
  // when it is loaded again, and asks the server which release that is.
  app.model.clientVersion('0.4.0');
  const asked = page.waitForResponse(r => new URL(r.url()).pathname === '/api/client/version', { timeout: 15000 });
  await ui.reload();
  await page.evaluate(() => { const d = document.getElementById('settings'); if (d && d.open) d.close(); });
  await ui.sl(() => window.__sl.openSettingsTab('computer'));
  assert.equal((await (await asked).json()).version, '0.4.0', 'the page asked the server which client it names');
});

test('Settings › Computer has Paired devices, and Pair a device… shows the address, the code, the link and the time left', async () => {
  await computer();
  assert.equal(await page.textContent('#ss-pairedDevices'), 'Paired devices');
  assert.equal(await section().locator('.set-section-desc').innerText(), 'Your own computers and phones, paired with Sleutel through the Sleutel client. A chat can use one when you switch it on '
    + 'in + › Computer. Nothing runs, is seen or typed on a device unless you allow it there, on the terms you set on that device; Sleutel cannot change those terms.');
  assert.equal((await section().locator('.list-empty').innerText()).trim(), 'No device is paired yet.');
  const get = section().getByRole('link', { name: 'Get the Sleutel client' });
  assert.equal(await get.getAttribute('href'), 'https://github.com/IvenGe/sleutel/releases/tag/client-v0.4.0', 'the release this server names');
  assert.equal(await get.getAttribute('target'), '_blank');
  assert.equal(await page.locator('#' + await get.getAttribute('aria-describedby')).innerText(), 'For Linux, Windows, Mac and Android, from the releases of Sleutel on GitHub');
  assert.equal(await section().getByRole('switch', { name: 'Pause all paired devices' }).isChecked(), false);
  await page.waitForFunction(() => [...document.querySelectorAll('#settings .set-index a')].some(a => a.textContent === 'Paired devices'), null, { timeout: 5000 })
    .catch(() => assert.fail('the index of the page names it'));

  const code = await openPair(), origin = new URL(app.url).origin;
  assert.match(code, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.equal(await page.textContent('#pairTitle'), 'Pair a device');
  assert.match(await dialogText(), new RegExp('^Install the Sleutel client on the device and open it\\. \\| In the client, enter this address and code: \\| Address \\| '
    + origin.replace(/[.]/g, '\\.') + ' \\| Code \\| ' + code + ' \\| Or paste this pairing link into the client: \\| ' + origin.replace(/[.]/g, '\\.') + '/#pair=' + code
    + ' \\| The code works once, for 10 minutes\\. \\((9:[0-5]\\d|10:00) left\\) \\| What commands print is kept in the chat, like any reply; screenshots are not kept\\. '
    + 'Turn on encryption \\(Settings › Security\\) to keep chats unreadable on the server\\.$'));
  // Close has the focus: a screen reader says the steps, the address, the code, the link and the time left with it.
  assert.match(await described('#pairClose'), new RegExp('^Install the Sleutel client on the device and open it\\. ?In the client, enter this address and code: ?Address ?' + origin.replace(/[.]/g, '\\.')
    + ' ?Code ?' + code + ' ?Or paste this pairing link into the client: ?' + origin.replace(/[.]/g, '\\.') + '/#pair=' + code + ' The code works once, for 10 minutes\\. \\((9:[0-5]\\d|10:00) left\\)$'));
  const left = async () => /\((\d+):(\d\d) left\)/.exec(await page.textContent('#pairLeft')).slice(1).map(Number).reduce((m, s) => m * 60 + s);
  const first = await left(); await sleep(2100);
  assert.ok(await left() < first, 'the time left counts down');
  assert.ok(toPaired.includes('POST /api/paired/code') && toPaired.includes('POST /api/paired/pending'), 'it made a code, and asks whether it was used: ' + toPaired.join(', '));
  // Closed and opened again, it shows the same code while that still works.
  await page.keyboard.press('Escape');
  assert.equal(await dialog().evaluate(d => d.open), false);
  assert.equal(await openPair(), code);
});

test('the fake device uses the code; the dialog shows its name and check code; Pair pairs it and the fake device hears so', async () => {
  await computer();
  const code = await openPair(), laptop = device({ name: 'Laptop', os: 'linux', osText: 'Ubuntu 24.04' });
  assert.equal((await laptop.pair(code)).status, 200);
  laptop.start();
  await page.waitForFunction(() => !!document.getElementById('pairYes'), null, { timeout: 10000, polling: 50 });
  const shown = `${laptop.check.slice(0, 3)} ${laptop.check.slice(3)}`;
  assert.equal(await dialogText(), `“Laptop” (Ubuntu 24.04) wants to pair. | Does the Sleutel client on that device show the check code ${shown}?`);
  assert.deepEqual((await page.locator('#pairDlg .dlg-foot button').allInnerTexts()).map(s => s.trim()), ['It does not, cancel', 'Pair “Laptop”']);
  assert.equal(await focusId(), 'pairAsk', 'the question has the focus: Enter does not pair by accident');
  assert.equal(await described('#pairAsk'), '“Laptop” (Ubuntu 24.04) wants to pair.', 'and says which device asks');
  await button('Pair “Laptop”').click();
  await toast(/^“Laptop” is paired\. Everything on it is off until you turn it on there, in the Sleutel client\.$/);
  assert.equal(await dialog().evaluate(d => d.open), false);
  await until(() => laptop.heard.some(h => h.status === 200 && h.json && h.json.paired === true), 'the device hears that it is paired');
  await rowOf('Laptop').waitFor();
  await page.waitForFunction(() => /Linux · client 0\.1\.0 · online/.test(document.querySelector('#setSandbox section[aria-labelledby="ss-pairedDevices"]').innerText), null, { timeout: 15000, polling: 100 });
  assert.deepEqual(await detailOf('Laptop'), ['Linux · client 0.1.0 · online', 'On the device: commands ask each time · screen and mouse off · files off']);
  assert.equal(await page.textContent('#ss-pairedDevices'), 'Paired devices (1)');
  assert.equal((await deviceNamed('Laptop')).state, 'paired');
});

test('It does not, cancel: nothing is paired and the fake device is told', async () => {
  await computer();
  const code = await openPair(), stranger = device({ name: 'Stranger', os: 'windows', osText: 'Windows 11' });
  assert.equal((await stranger.pair(code)).status, 200);
  stranger.start();
  await page.waitForFunction(() => !!document.getElementById('pairNo'), null, { timeout: 10000, polling: 50 });
  assert.match(await dialogText(), /^“Stranger” \(Windows 11\) wants to pair\./);
  await button('It does not, cancel').click();
  await page.waitForFunction(() => !!document.getElementById('pairNew'), null, { timeout: 10000, polling: 50 });
  assert.equal(await dialogText(), 'Nothing was paired, and the Sleutel client on that device was told so. To pair your own device, make a new code.');
  assert.equal(await focusId(), 'pairNew');
  assert.equal(await described('#pairNew'), 'Nothing was paired, and the Sleutel client on that device was told so. To pair your own device, make a new code.', 'New code says why with it');
  await until(() => stranger.heard.some(h => h.status === 401 && h.json && h.json.error === 'cancelled'), 'the device hears it was cancelled');
  assert.equal(await deviceNamed('Stranger'), undefined);
  await page.keyboard.press('Escape');
  assert.equal(await rowOf('Stranger').count(), 0);
});

test('an expired code says so, and New code makes another', async () => {
  await computer();
  // The code of the last test was used: a new one is made.
  const code = await openPair(), made = toPaired.filter(r => r === 'POST /api/paired/code').length;
  clock.ahead(10 * 60e3 + 1000);
  await page.waitForFunction(() => !!document.getElementById('pairNew'), null, { timeout: 10000, polling: 50 });
  assert.equal(await dialogText(), 'This code has expired. Make a new one to pair a device.');
  assert.deepEqual((await page.locator('#pairDlg .dlg-foot button').allInnerTexts()).map(s => s.trim()), ['Close', 'New code']);
  assert.equal(await focusId(), 'pairNew');
  assert.equal(await described('#pairNew'), 'This code has expired. Make a new one to pair a device.', 'New code says why with it');
  await button('New code').click();
  await page.waitForSelector('#pairCode');
  const again = (await page.locator('#pairCode').innerText()).trim();
  assert.notEqual(again, code);
  assert.equal(toPaired.filter(r => r === 'POST /api/paired/code').length, made + 1);
  assert.match(await page.textContent('#pairLeft'), /\((9:[0-5]\d|10:00) left\)/, 'by the server\'s clock, which is ten minutes ahead of this browser\'s now');
  assert.equal(await focusId(), 'pairClose', 'the focus stays in the dialog');
  const late = device({ name: 'Late' });
  assert.deepEqual((await late.pair(code)).body, { error: 'code' }, 'the old code no longer works');
});

test('the row says online, offline since, paused on the device, and what the device reports', async () => {
  await pairedDevice({ name: 'Phone', os: 'android', osText: 'Android 15', can: ['commands', 'screen', 'input'],
    report: { terms: { commands: 'ask', screen: 'ask', input: 'ask', files: 'off' }, paused: false, locked: false, shell: 'bash', workdir: '~/Sleutel', can: ['commands', 'screen', 'input'] } });
  const until18 = Date.now() + 20 * 3600e3;
  await pairedDevice({ name: 'Desk', os: 'windows', osText: 'Windows 11',
    report: { terms: { commands: 'allow', screen: 'off', input: 'off', files: 'off' }, standing: { commands: until18 }, paused: true, locked: false, shell: 'PowerShell', workdir: '%USERPROFILE%\\Sleutel', can: ['commands'] } });
  const old = await pairedDevice({ name: 'Old', os: 'macos', osText: 'macOS 15' });
  await old.stop(); await sleep(500);                 // the server hears its open poll close
  clock.ahead(71e3);
  await until(async () => (await deviceNamed('Old')).online === false, 'Old offline');
  await computer();
  assert.equal(await page.textContent('#ss-pairedDevices'), 'Paired devices (4)');
  assert.deepEqual(await detailOf('Laptop'), ['Linux · client 0.1.0 · online', 'On the device: commands ask each time · screen and mouse off · files off']);
  assert.deepEqual(await detailOf('Phone'), ['Android · client 0.1.0 · online', 'On the device: commands, screen and touch ask each time · files off']);
  const [deskLine, deskTerms] = await detailOf('Desk');
  assert.equal(deskLine, 'Windows · client 0.1.0 · paused on the device');
  const end = await page.evaluate(t => new Date(t).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' }), until18);
  assert.equal(deskTerms, `On the device: commands allowed until ${end} · screen and mouse off · files off`);
  const seen = (await deviceNamed('Old')).seen, at = await page.evaluate(t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), seen);
  assert.deepEqual(await detailOf('Old'), [`Mac · client 0.1.0 · offline since ${at}`, 'On the device: commands ask each time · screen and mouse off · files off']);
  // In the order they were paired, and each with its menu.
  assert.deepEqual(await section().locator('.pn-main > b').allInnerTexts(), ['Laptop', 'Phone', 'Desk', 'Old']);
  assert.deepEqual(await options('Phone'), ['Ask in Sleutel too', 'Rename…', 'Unpair…']);
});

test('a device marked cloned reads so in red and offers only Unpair', async () => {
  const twin = await pairedDevice({ name: 'Twin', os: 'linux' });
  await twin.stop(); await sleep(300);
  // A second program with the same key: its run and the first one take turns.
  const first = twin.run, second = twin.restart(), job = 'j-000000000000';
  assert.equal((await twin.request('state', { job, state: 'asking' }, { run: second })).status, 200);
  assert.deepEqual(await twin.request('state', { job, state: 'asking' }, { run: first }), { status: 401, json: { error: 'cloned' } });
  assert.equal((await deviceNamed('Twin')).state, 'cloned');
  await computer();
  assert.deepEqual(await detailOf('Twin'), ['Two programs answer as “Twin”. Unpair it, then pair it again.']);
  const red = await rowOf('Twin').locator('.paired-bad').evaluate(n => getComputedStyle(n).color);
  const danger = await page.evaluate(() => { const p = document.createElement('p'); p.style.color = 'var(--danger)'; document.body.appendChild(p); const c = getComputedStyle(p).color; p.remove(); return c; });
  assert.equal(red, danger, 'in the colour of an error');
  assert.deepEqual(await options('Twin'), ['Unpair…']);
  await option('Twin', 'Unpair…');
  assert.deepEqual(await page.locator('#cfTitle, #cfText, #cfYes').allInnerTexts(), ['Unpair “Twin”?',
    'Sleutel can no longer reach it. The client on it stops what it is doing, deletes its key and says that it was unpaired.', 'Unpair']);
  await page.click('#cfYes');
  await toast(/^“Twin” is unpaired\./);
  await page.waitForFunction(() => ![...document.querySelectorAll('#setSandbox .pn-main > b')].some(b => b.textContent === 'Twin'), null, { timeout: 10000 });
});

test('the row menu: Ask in Sleutel too is a pick-one list, and the server keeps the choice', async () => {
  await computer();
  await option('Phone', 'Ask in Sleutel too');
  const lines = page.locator('.menu [role=menuitemradio]');
  assert.deepEqual((await lines.allInnerTexts()).map(s => s.trim()), ['No, the device asks', 'Before risky commands', 'Before every command and action']);
  assert.deepEqual(await lines.evaluateAll(b => b.map(x => x.getAttribute('aria-checked'))), ['true', 'false', 'false']);
  assert.equal(await focusName(), 'No, the device asks', 'the menu opens on the choice there is');
  await page.getByRole('menuitemradio', { name: 'Before risky commands' }).click();
  await toast(/^Sleutel asks you too before risky commands on “Phone”\.$/);
  await until(async () => (await deviceNamed('Phone')).pageAsks === 'risky', 'the server keeps it');
  assert.equal(await focusName(), 'Options for Phone', 'the focus goes back to the row\'s menu');
  await option('Phone', 'Ask in Sleutel too');
  assert.deepEqual(await page.locator('.menu [role=menuitemradio]').evaluateAll(b => b.map(x => x.getAttribute('aria-checked'))), ['false', 'true', 'false']);
  await page.keyboard.press('Escape');
});

test('Rename and Unpair, with its question; the fake device then gets revoked', async () => {
  await computer();
  await option('Old', 'Rename…');
  await page.waitForSelector('#editor[open]');
  assert.equal(await page.textContent('#edTitle'), 'Rename “Old”');
  assert.equal(await page.inputValue('#ed-name'), 'Old');
  await page.fill('#ed-name', '   ');
  await page.click('#edSave');
  assert.equal(await page.textContent('#ed-name-err'), 'Give it a name.');
  await page.fill('#ed-name', 'Old Mac');
  await page.click('#edSave');
  await page.waitForFunction(() => !document.getElementById('editor').open, null, { timeout: 10000 });
  await rowOf('Old Mac').waitFor();
  assert.equal((await listed()).devices.find(d => d.os === 'macos').name, 'Old Mac', 'the server keeps the name');
  assert.equal(await focusName(), 'Options for Old Mac', 'the focus goes back to the row, under its new name');

  const laptop = devices.find(d => d.name === 'Laptop');
  assert.ok(laptop.running, 'the client still polls');
  await option('Laptop', 'Unpair…');
  assert.deepEqual(await page.locator('#cfTitle, #cfText, #cfYes').allInnerTexts(), ['Unpair “Laptop”?',
    'Sleutel can no longer reach it. The client on it stops what it is doing, deletes its key and says that it was unpaired.', 'Unpair']);
  await page.click('#cfNo');
  assert.ok(await deviceNamed('Laptop'), 'Cancel unpairs nothing');
  await option('Laptop', 'Unpair…');
  await page.click('#cfYes');
  await toast(/^“Laptop” is unpaired\. If that device is lost: its key no longer works\. It never gave access to your chats\.$/);
  await until(() => laptop.heard.some(h => h.status === 401 && h.json && h.json.error === 'revoked'), 'the client hears it was unpaired');
  await until(() => !laptop.running, 'it stops polling');
  assert.equal(await deviceNamed('Laptop'), undefined);
  await page.waitForFunction(() => ![...document.querySelectorAll('#setSandbox .pn-main > b')].some(b => b.textContent === 'Laptop'), null, { timeout: 10000 });
  assert.equal(await focusName(), 'Options for Phone', 'the focus goes to the row that took its place');
});

test('Pause all paired devices: the rows say paused in Sleutel', async () => {
  await computer();
  const sw = section().getByRole('switch', { name: 'Pause all paired devices' });
  assert.equal(await page.locator('#' + (await sw.getAttribute('aria-describedby')).split(' ').pop()).innerText(), 'While on, Sleutel sends nothing to any of your devices.');
  await sw.check();
  await page.waitForFunction(() => /paused in Sleutel/.test(document.querySelector('#setSandbox section[aria-labelledby="ss-pairedDevices"]').innerText), null, { timeout: 10000 });
  assert.deepEqual((await detailOf('Phone'))[0], 'Android · client 0.1.0 · paused in Sleutel');
  assert.deepEqual((await detailOf('Old Mac'))[0], 'Mac · client 0.1.0 · paused in Sleutel');
  assert.equal((await listed()).pausedAll, true);
  const phone = await deviceNamed('Phone');
  assert.deepEqual((await api('POST', '/paired/act', { device: phone.id, chat: { id: 'c1', title: 'Plan the trip' }, job: { do: 'run', command: 'ls' } })).json,
    { done: { status: 'refused', reason: 'paused-all' } }, 'the relay sends nothing');
  assert.equal(await sw.isChecked(), true);
  await computer();
  assert.equal(await section().getByRole('switch', { name: 'Pause all paired devices' }).isChecked(), true, 'as the server keeps it');
  await section().getByRole('switch', { name: 'Pause all paired devices' }).uncheck();
  await page.waitForFunction(() => !/paused in Sleutel/.test(document.querySelector('#setSandbox section[aria-labelledby="ss-pairedDevices"]').innerText), null, { timeout: 10000 });
  assert.equal((await detailOf('Phone'))[0], 'Android · client 0.1.0 · online');
  assert.equal((await listed()).pausedAll, false);
});

test('the updater\'s line: signed versions only; on hold with its text', async () => {
  const updater = async status => {
    await page.unroute('**/update.json');
    if (status) await page.route('**/update.json', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(status) }));
    await computer();
    await sleep(300);
    const n = page.locator('#pairedUpdates');
    return (await n.count()) && await n.isVisible() ? (await n.innerText()).trim() : '';
  };
  const base = { auto: true, when: 'hourly', branch: 'main', checkedAt: new Date().toISOString(), latest: '1a2b3c4d5e6f', installed: '0f9e8d7c6b5a' };
  try {
    assert.equal(await updater(null), '', 'a server without the updater says nothing');
    assert.equal(await updater({ ...base, auto: false, result: 'off' }), '', 'nor one whose updater is off');
    assert.equal(await updater({ ...base, result: 'up-to-date' }), 'Updates of this server: only signed versions are installed while a device is paired.');
    assert.equal(await updater({ ...base, result: 'refused', message: 'Not updated: 1a2b3c4 has no signature that git verify-commit accepts. Devices are paired with this server, so only signed versions are installed (README: Paired devices, updates). Nothing was installed.' }),
      'Updates of this server are on hold: devices are paired, and the newest version is not signed. Ask whoever runs your Sleutel (see the README: Paired devices, updates).');
  } finally { await page.unroute('**/update.json'); }
});

test('keyboard: the dialog takes and gives back the focus; at 390 px nothing is cut', async () => {
  await computer();
  await page.focus('#pairedPair');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => { const d = document.getElementById('pairDlg'); return d.open && !!document.getElementById('pairCode') && d.contains(document.activeElement); }, null, { timeout: 10000 });
  assert.equal(await focusId(), 'pairClose');
  // Tab reaches nothing behind the dialog: it is modal, so the page under it is inert.
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => { const a = document.activeElement; return !a || a === document.body || document.getElementById('pairDlg').contains(a); }), 'Tab ' + (i + 1));
  }
  await page.focus('#pairClose');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('pairDlg').open);
  assert.equal(await focusId(), 'pairedPair', 'back on Pair a device…');
  // Close by its button gives the focus back too.
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('pairDlg').open && !!document.getElementById('pairCode'));
  await page.click('#pairClose');
  await page.waitForFunction(() => !document.getElementById('pairDlg').open);
  assert.equal(await focusId(), 'pairedPair');

  const phone = await open(app, { viewport: { width: 390, height: 844 } });
  try {
    const p = phone.page;
    await phone.sl(() => window.__sl.openSettingsTab('computer'));
    await p.waitForFunction(() => { const s = document.querySelector('#setSandbox section[aria-labelledby="ss-pairedDevices"]'); return !!s && /Phone/.test(s.innerText) && !/Loading…/.test(s.innerText); }, null, { timeout: 20000 });
    const cut = () => p.evaluate(() => {
      const out = [], s = document.querySelector('#setSandbox section[aria-labelledby="ss-pairedDevices"]');
      for (const n of [s, ...s.querySelectorAll('.pn-row, .pn-main, .pn-main span, .set-row, .pn-foot, a, button, p'), ...document.querySelectorAll('#pairDlg[open] .dlg, #pairDlg[open] .dlg *')]) {
        const r = n.getBoundingClientRect();
        if (!r.width) continue;
        if (n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflowX !== 'visible') out.push(`${n.tagName}.${n.className} scrolls ${n.scrollWidth}>${n.clientWidth}`);
        if (r.right > innerWidth + 0.5 || r.left < -0.5) out.push(`${n.tagName}.${n.className} #${n.id} out of the screen ${Math.round(r.left)}..${Math.round(r.right)}`);
      }
      return out;
    });
    assert.deepEqual(await cut(), []);
    await p.locator('#pairedPair').scrollIntoViewIfNeeded();
    await p.click('#pairedPair');
    await p.waitForFunction(() => document.getElementById('pairDlg').open && !!document.getElementById('pairLink'));
    assert.deepEqual(await cut(), [], 'the dialog, its address and its link fit');
    const box = await p.locator('#pairDlg').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390, `the dialog stays on the screen: ${JSON.stringify(box)}`);
  } finally { await phone.close(); }
  // On a touch phone every control of the section can be tapped: 40 px high, as the other controls of Settings.
  const touch = await open(app, { viewport: { width: 360, height: 780 }, context: { hasTouch: true, isMobile: true } });
  try {
    const p = touch.page;
    await touch.sl(() => window.__sl.openSettingsTab('computer'));
    await p.waitForFunction(() => { const s = document.querySelector('#setSandbox section[aria-labelledby="ss-pairedDevices"]'); return !!s && /Phone/.test(s.innerText) && !/Loading…/.test(s.innerText); }, null, { timeout: 20000 });
    const small = await p.evaluate(() => [...document.querySelectorAll('#setSandbox section[aria-labelledby="ss-pairedDevices"] a, #setSandbox section[aria-labelledby="ss-pairedDevices"] button')]
      .filter(n => n.getAttribute('role') !== 'switch')            // the shared switch of Settings, 44 by 26, as everywhere
      .map(n => [n.id || n.textContent.trim(), Math.round(n.getBoundingClientRect().height)]).filter(([, h]) => h && h < 40));
    assert.deepEqual(small, []);
  } finally { await touch.close(); }
});

// On a small phone the address in Pair a device is typed into the client by hand: it stands on one line, under its
// label, instead of breaking after any letter in a narrow column next to the label. The code too; the pairing link,
// which is pasted, still breaks where it must.
test('on a 360x640 phone the address in Pair a device stands on one line', async () => {
  const touch = await open(app, { viewport: { width: 360, height: 640 }, context: { hasTouch: true, isMobile: true } });
  try {
    const p = touch.page;
    await touch.sl(() => window.__sl.openSettingsTab('computer'));
    await p.waitForFunction(() => { const s = document.querySelector('#setSandbox section[aria-labelledby="ss-pairedDevices"]'); return !!s && !/Loading…/.test(s.innerText) && !!document.getElementById('pairedPair'); }, null, { timeout: 20000 });
    await p.locator('#pairedPair').scrollIntoViewIfNeeded();
    await p.click('#pairedPair');
    await p.waitForFunction(() => document.getElementById('pairDlg').open && !!document.getElementById('pairCode'), null, { timeout: 10000 });
    const lines = await p.evaluate(() => Object.fromEntries(['pairAddress', 'pairCode', 'pairLink'].map(id => {
      const c = document.getElementById(id), r = document.createRange(); r.selectNodeContents(c);
      return [id, { text: c.textContent, lines: new Set([...r.getClientRects()].filter(x => x.width).map(x => Math.round(x.top))).size, right: Math.round(c.getBoundingClientRect().right) }];
    })));
    assert.equal(lines.pairAddress.text, new URL(app.url).origin);
    assert.equal(lines.pairAddress.lines, 1, `the address stands on ${lines.pairAddress.lines} lines: ${JSON.stringify(lines)}`);
    assert.equal(lines.pairCode.lines, 1);
    assert.ok(Object.values(lines).every(l => l.right <= 360), `all of it stays on the screen: ${JSON.stringify(lines)}`);
    assert.deepEqual(touch.errors.filter(e => !/Failed to load resource/.test(e)), []);
  } finally { await touch.close(); }
});

// The server's disk is full (IMPROVE3: a write the disk refuses answers 507 { error: 'disk' }, a word for the page): the
// paired devices say so in words for people, never the bare word of the answer.
test('a change of the paired devices that the server has no room for says so in words for people', async () => {
  await computer();
  const NO_ROOM = 'The Sleutel server has no room left, so this was not saved. Whoever runs the server can free some space on its disk.';
  const full = r => r.fulfill({ status: 507, contentType: 'application/json', body: JSON.stringify({ error: 'disk' }) });
  await page.route('**/api/paired/pause', full);
  try {
    const sw = section().getByRole('switch', { name: 'Pause all paired devices' }), was = await sw.isChecked();
    // A toast of an earlier test can still show (the one of Unpair stays 4.8 s, and the tests after it can take less):
    // it goes first, so that the toast waited for is the answer of this click, as in the test below.
    await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
    await sw.click();
    await page.waitForFunction(() => document.getElementById('toast').classList.contains('is-on'), null, { timeout: 10000, polling: 50 });
    assert.equal(await page.locator('#toast').textContent(), NO_ROOM);
    assert.equal(await sw.isChecked(), was, 'the switch is as the server keeps it');
  } finally { await page.unroute('**/api/paired/pause', full); }
});

// IMPROVE3 note 14 (errors-5, errors-2, recent-1): the paired devices say what went wrong with the Sleutel server in the
// words of the rest of the page (core/server.js serverWords). The API's own 500 ('Server error', which says nothing) and
// a page of nginx in its place are no proper answer, with their status; a refusal the server says in a sentence keeps
// it; the sign-in page in the place of the answer is a sign-in that ran out. Each says so where it was asked: a toast
// and the switch as it was for Pause all, the dialog for Pair a device. A sign-in that ran out is renewed in another
// tab, as Settings › Computer and Shared links say it: Settings can be open over a private chat, which a reload ends
// (changed on purpose in the IMPROVE3 part 4 fix round: it said to reload the page).
const IMPROPER = n => `The Sleutel server did not answer properly (error ${n}). Try again in a moment.`;
const SIGNED_OUT = 'You are signed out of this site. Open this site in another tab to sign in again.';
const SIGN_IN = r => r.fulfill({ status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login?redirect_url=%2Fapi%2Fpaired' }, body: '' });
const NGINX = n => r => r.fulfill({ status: n, contentType: 'text/html', body: `<html><body><center><h1>${n} Bad Gateway</h1></center><hr><center>nginx</center></body></html>` });
const API_500 = r => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Server error' }) });
test('Pause all and Pair a device say what went wrong with the Sleutel server in the words of the page, and a sign-in that ran out as such', async () => {
  await computer();
  const sw = section().getByRole('switch', { name: 'Pause all paired devices' });
  for (const [what, answer, words] of [['the API\'s 500', API_500, IMPROPER(500)], ['a 502 page of nginx', NGINX(502), IMPROPER(502)], ['the sign-in page', SIGN_IN, SIGNED_OUT]]) {
    await page.route('**/api/paired/pause', answer);
    try {
      const was = await sw.isChecked();
      await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
      await sw.click();
      await page.waitForFunction(() => document.getElementById('toast').classList.contains('is-on'), null, { timeout: 10000, polling: 50 });
      assert.equal(await page.locator('#toast').textContent(), words, what);
      assert.equal(await sw.isChecked(), was, `${what}: the switch goes back`);
    } finally { await page.unroute('**/api/paired/pause', answer); }
  }
  // Pair a device: the code could not be made. A code of an earlier test that still works shows first: it expires (the
  // server's clock goes past its ten minutes), and New code asks for another.
  await button('Pair a device…', section()).click();
  await page.waitForFunction(() => document.getElementById('pairDlg').open && (!!document.getElementById('pairNew') || !!document.getElementById('pairCode')), null, { timeout: 10000, polling: 50 });
  if (!(await page.locator('#pairNew').count())) { clock.ahead(10 * 60e3 + 1000); await page.waitForSelector('#pairNew', { timeout: 10000 }); }
  const EXPIRED = 'This code has expired. Make a new one to pair a device.';
  const said = async answer => {
    await page.route('**/api/paired/code', answer);
    try {
      const was = await page.locator('#pairEnd').innerText();
      await page.click('#pairNew');
      await page.waitForFunction(w => { const e = document.getElementById('pairEnd'); return !!e && !!document.getElementById('pairNew') && e.textContent !== w; }, was, { timeout: 10000, polling: 50 });
      return (await page.locator('#pairEnd').innerText()).trim();
    } finally { await page.unroute('**/api/paired/code', answer); }
  };
  assert.equal((await page.locator('#pairEnd').innerText()).trim(), EXPIRED);
  assert.equal(await said(API_500), IMPROPER(500));
  assert.equal(await said(r => r.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: 'You made 10 pairing codes in the last hour. Use one of those, or wait a while.' }) })),
    'You made 10 pairing codes in the last hour. Use one of those, or wait a while.', 'a refusal in the server\'s own words keeps them');
  assert.equal(await said(SIGN_IN), SIGNED_OUT);
  await page.evaluate(() => document.getElementById('pairDlg').close());
});

// The list of devices that could not be had says why, in the same words, never that the server could not be reached
// when it answered.
test('the list of paired devices that could not be loaded says why', async () => {
  for (const [answer, words] of [[API_500, IMPROPER(500)], [SIGN_IN, SIGNED_OUT]]) {
    await page.route('**/api/paired', answer);
    try {
      await ui.reload();                                          // a page that has no list of devices yet
      await page.evaluate(() => { const d = document.getElementById('settings'); if (d && d.open) d.close(); });
      await ui.sl(() => window.__sl.openSettingsTab('computer'));
      await page.waitForFunction(() => { const s = document.querySelector('#setSandbox section[aria-labelledby="ss-pairedDevices"]'); return !!s && /could not be loaded/.test(s.innerText); }, null, { timeout: 20000, polling: 50 });
      assert.equal((await section().locator('.list-empty').innerText()).trim(), 'The paired devices could not be loaded. ' + words);
    } finally { await page.unroute('**/api/paired', answer); }
  }
  await ui.reload();
  await computer();
  assert.ok(await rowOf('Phone').count(), 'the list once the server answers');
});

// A request the server takes and never answers (an API that restarts behind nginx, a connection the browser does not
// see break) ends after 20 seconds: the Rename editor then says so and lets go of Save, Cancel, × and Esc, which wait
// while it saves. Before IMPROVE3 it said Saving… for good, and none of them worked.
test('Rename… whose request is never answered ends after 20 seconds with the words of a server that did not answer in time, and Cancel closes it', async () => {
  await computer();
  const hang = () => {};
  await page.route('**/api/paired/rename', hang);
  try {
    await option('Phone', 'Rename…');
    await page.waitForSelector('#editor[open]');
    await page.fill('#ed-name', 'Phone at home');
    await page.click('#edSave');
    await page.waitForFunction(() => document.getElementById('edSave').textContent === 'Saving…', null, { timeout: 5000, polling: 50 });
    await page.waitForFunction(() => /did not answer in time/.test(document.querySelector('#editor .key-status').textContent), null, { timeout: 30000, polling: 200 });
    assert.equal(await page.locator('#editor .key-status').textContent(), 'The Sleutel server did not answer in time. Try again in a moment.');
    assert.equal(await page.textContent('#edSave'), 'Rename', 'Save lets go');
    assert.equal(await page.getAttribute('#edCancel', 'aria-disabled'), null);
    await page.click('#edCancel');
    if (await page.locator('#confirm[open]').count()) await page.click('#cfYes');
    await page.waitForFunction(() => !document.getElementById('editor').open, null, { timeout: 5000, polling: 50 });
    assert.equal((await listed()).devices.some(d => d.name === 'Phone'), true, 'nothing was renamed');
  } finally { await page.unroute('**/api/paired/rename', hang); }
});

// IMPROVE3 part 4 fix round: the list of paired devices that could not be loaded says why as a status (a reader hears it
// when it takes the place of 'Loading…'), with Try again, which asks the server again without closing Settings; the
// focus then goes to the line that says why, drawn anew, or to the heading of the section once the list came.
test('the list of paired devices that could not be loaded has Try again, and says why to a reader', async () => {
  let down = true;
  const answer = r => (down ? API_500(r) : r.fallback());
  await page.route('**/api/paired', answer);
  try {
    await ui.reload();
    await page.evaluate(() => { const d = document.getElementById('settings'); if (d && d.open) d.close(); });
    await ui.sl(() => window.__sl.openSettingsTab('computer'));
    await page.waitForFunction(() => !!document.getElementById('pairedAgain'), null, { timeout: 20000, polling: 50 });
    const line = section().locator('.list-empty');
    assert.deepEqual([(await line.innerText()).trim(), await line.getAttribute('role'), (await button('Try again', section()).count())],
      ['The paired devices could not be loaded. ' + IMPROPER(500), 'status', 1]);
    // Still down: the line is drawn anew and gets the focus, so that a reader hears it again.
    await page.click('#pairedAgain');
    await page.waitForFunction(() => { const a = document.activeElement; return !!a && a.matches('#pairedBody p.list-empty[role=status]'); }, null, { timeout: 20000, polling: 50 });
    // Back: the list comes, and the focus goes to the heading of the section.
    down = false;
    await page.click('#pairedAgain');
    await page.waitForFunction(() => !!document.querySelector('#pairedBody .pn-row') && document.activeElement && document.activeElement.id === 'ss-pairedDevices', null, { timeout: 20000, polling: 50 });
    assert.ok(await rowOf('Phone').count(), 'the list once the server answers');
  } finally { await page.unroute('**/api/paired', answer); }
});
