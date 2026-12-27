'use strict';
// Settings › Data controls › Backup, step 4: keys and passwords. Download everything puts the API keys, the key of the
// local model, the tokens of connectors and the saved passwords in a backup only when Keys and passwords is ticked,
// sealed with a passphrase typed twice; Restore from backup opens them with that passphrase, and a key goes only where
// this device has none (web/app/features/backup.js; the rules are web/app/core/backup-file.js secretsPart, openSecrets
// and planSecrets, tested in test/unit/backup-file.test.js). With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test --test-concurrency=1 test/ui/backup-keys.test.js
//
// The tests build on each other in this order: the first turns encryption on, puts in the keys and the saved passwords
// and makes the backup the next ones restore; the last one turns encryption off.
//
// Seen failing before step 4 (on the commit of step 3): the first test waited in vain for the box Keys and passwords
// in the Download dialog; the others failed after it, as they restore the backup it makes.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto'), fs = require('fs');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
  // The AIs the tests restore by their address (box.example.com, lab2.example.com) are asked for their models once they
  // are here: that goes nowhere outside this machine.
  await page.route(/^https:\/\/[^/]*\.example\.com\//, r => r.abort('connectionrefused'));
  await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

const LOCK = 'correct horse battery staple';           // the passphrase of encryption on this device
const PASS = 'the passphrase of this backup';          // the one the keys and passwords of the backup are sealed with
// What the seed holds that a backup may hold only sealed: two keys, the key of the local model, the token of a
// connector, a saved password and a sandbox secret.
const VALUES = ['sk-test-KEYS-OPENAI-1A', 'AIza-KEYS-GEMINI-2B', 'LOCALKEY-KEYS-3C', 'TOKEN-KEYS-4D', 'PASS-KEYS-5E', 'NPM-KEYS-6F'];
const ITEMS = [{ kind: 'login', name: 'Bank', url: 'https://bank.example.com', user: 'ada', pass: 'PASS-KEYS-5E' }, { kind: 'secret', name: 'NPM_TOKEN', pass: 'NPM-KEYS-6F', env: '*' }];
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const seen = (what, fn, arg, ms = 20000) => page.waitForFunction(fn, arg, { timeout: ms }).catch(() => { throw new Error(`waited ${ms / 1000} s for ${what}`); });
const toastText = () => page.evaluate(() => { const t = document.getElementById('toast'); return t.classList.contains('is-on') ? (t.querySelector('.toast-text') || t).textContent : ''; });
const toast = re => page.waitForFunction(([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test((t.querySelector('.toast-text') || t).textContent); }, [re.source, re.flags], { timeout: 120000 })
  .catch(async () => { throw new Error(`waited in vain for the message ${re}; it says: ${await toastText()}`); });
const clearToast = () => ui.sl(() => { const t = document.getElementById('toast'); t.textContent = ''; t.classList.remove('is-on'); });
// The saved items as core/passwords.js gives them (the one way to them), without their ids and times.
const items = () => ui.sl(async () => (await import('/app/core/passwords.js')).listItems().map(({ id, updatedAt, ...x }) => x));
const S = () => ui.sl(() => JSON.parse(JSON.stringify(window.__sl.S)));
const shows = id => page.evaluate(i => { const n = document.getElementById(i); return !!n && !n.closest('[hidden]') && n.getClientRects().length > 0; }, id);
const errorOf = id => page.evaluate(i => { const n = document.getElementById(`ed-${i}-err`); return n ? n.textContent : null; }, id);

// Encryption turned on through Security › Encryption, as a person does it.
async function encrypt() {
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await page.locator('#lockRow button', { hasText: 'Encrypt with a passphrase' }).click();
  await page.waitForSelector('#editor[open]');
  await ui.sl(() => { document.getElementById('toast').textContent = ''; });
  await page.fill('#ed-p1', LOCK); await page.fill('#ed-p2', LOCK); await page.click('#edSave');
  await page.waitForFunction(() => document.getElementById('confirm').open || document.getElementById('toast').textContent === 'Encryption is on');
  if (await page.evaluate(() => document.getElementById('confirm').open)) await page.click('#cfYes');
  await page.waitForFunction(() => document.getElementById('toast').textContent === 'Encryption is on');
}
// The Download dialog, open.
async function downloadDialog() {
  await ui.sl(() => window.__sl.openSettingsTab('data'));
  await page.click('#backupBtn');
  await seen('the Download dialog', () => document.getElementById('editor').open && document.getElementById('edTitle').textContent === 'Download everything');
}
// Download of the dialog that is open: the zip and its entries, read in the page as a restore reads them.
async function download() {
  const got = page.waitForEvent('download', { timeout: 180000 });
  await page.click('#edSave');
  await seen('the dialog to close once the backup starts', () => !document.getElementById('editor').open);
  const file = await got, buf = fs.readFileSync(await file.path());
  await toast(/^Backup downloaded/);
  const read = await page.evaluate(async b64 => {
    const z = await window.JSZip.loadAsync(b64, { base64: true }), out = {};
    for (const [name, f] of Object.entries(z.files)) out[name] = f.dir ? null : await f.async('base64');
    return out;
  }, buf.toString('base64'));
  const entries = Object.fromEntries(Object.entries(read).map(([k, v]) => [k, v === null ? null : Buffer.from(v, 'base64')]));
  return { buf, entries, json: name => JSON.parse(entries[name].toString('utf8')) };
}
// No value of the seed in clear, nor as base64, in any entry of the zip nor in the zip itself.
function holdsNone(z) {
  for (const [name, b] of [...Object.entries(z.entries), ['the zip', z.buf]]) {
    if (!b) continue;
    for (const v of VALUES) {
      assert.ok(!b.includes(Buffer.from(v)), `${name} holds ${v}`);
      assert.ok(!b.toString('utf8').includes(Buffer.from(v).toString('base64').slice(0, 16)), `${name} holds ${v} as base64`);
    }
  }
}
// The backup chosen in Restore from backup, as a person picks it in the file dialog.
async function choose(buf) {
  await ui.sl(() => window.__sl.openSettingsTab('data'));
  await clearToast();
  await page.waitForSelector('#restoreFile', { state: 'attached', timeout: 10000 });
  await page.setInputFiles('#restoreFile', { name: 'sleutel-backup-2026-12-26.zip', mimeType: 'application/zip', buffer: buf });
}
// The summary as it shows: its notes and its checkboxes with their state.
async function summary() {
  await seen('the summary', () => document.getElementById('editor').open && document.getElementById('edTitle').textContent === 'Restore from backup', null, 60000);
  return page.evaluate(() => ({ notes: [...document.querySelectorAll('#edBody .pn-note')].filter(n => !n.closest('[hidden]')).map(n => n.textContent),
    checks: [...document.querySelectorAll('#edBody input[type=checkbox]')].map(c => [c.closest('label').textContent.trim(), c.checked]) }));
}
const closed = () => seen('the summary to close', () => !document.getElementById('editor').open);
const HOLDS = 'The backup holds 4 keys and 2 saved passwords, encrypted. Keys go only where this device has none.';

let zip = null;

test('keys and passwords go into a backup only when ticked, sealed with the passphrase typed twice', async () => {
  // Saved passwords exist only with encryption on.
  await encrypt();
  await ui.sl(async ([items]) => {
    const sl = window.__sl, S = sl.S;
    S.keys.openai = 'sk-test-KEYS-OPENAI-1A'; S.keys.gemini = 'AIza-KEYS-GEMINI-2B'; S.localKey = 'LOCALKEY-KEYS-3C';
    S.connectors.push({ id: 'k-cal', name: 'calendar', url: 'https://mcp.example.com/mcp', token: 'TOKEN-KEYS-4D', on: false });
    sl.saveSettings();
    if (!(await import('/app/core/passwords.js')).putItems(items)) throw new Error('not kept');
  }, [ITEMS]);

  // The box is there, off, and the passphrase fields show only once it is ticked.
  await downloadDialog();
  assert.equal(await page.isChecked('#ed-bkKeys'), false);
  assert.equal(await page.evaluate(() => document.getElementById('ed-bkKeys').closest('label').textContent.trim()), 'Keys and passwords');
  assert.equal(await page.evaluate(() => document.querySelector('#edf-bkKeys .help').textContent),
    'Your API keys, the keys of connectors and your saved passwords, encrypted with a passphrase you choose. Without it nobody can open them, Sleutel neither.');
  assert.deepEqual([await shows('ed-bkPass'), await shows('ed-bkPass2')], [false, false]);
  const plain = await download();
  assert.ok(!('secrets.sealed.json' in plain.entries), 'unticked: no sealed part');
  const pm = plain.json('manifest.json');
  assert.deepEqual([pm.sealed, Object.keys(pm.parts).includes('secrets.sealed.json'), 'keys' in pm.counts, 'saved' in pm.counts], [false, false, false, false]);
  holdsNone(plain);

  // Ticked: too short a passphrase, then two that differ, each says so under its field, and nothing is downloaded.
  await downloadDialog();
  await page.check('#ed-bkKeys');
  assert.deepEqual([await shows('ed-bkPass'), await shows('ed-bkPass2')], [true, true]);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#edf-bkPass label, #edf-bkPass2 label')].map(l => l.textContent)),
    ['Passphrase for this backup', 'The same passphrase again']);
  const downloads = [], took = d => downloads.push(d);
  page.on('download', took);
  try {
    await page.fill('#ed-bkPass', 'seven 7'); await page.fill('#ed-bkPass2', 'seven 7');
    await page.click('#edSave');
    await seen('the message under the passphrase', () => !!document.getElementById('ed-bkPass-err'));
    assert.equal(await errorOf('bkPass'), 'Use at least 8 characters.');
    await page.fill('#ed-bkPass', PASS); await page.fill('#ed-bkPass2', PASS + '.');
    await page.click('#edSave');
    await seen('the message under the second passphrase', () => !!document.getElementById('ed-bkPass2-err'));
    assert.equal(await errorOf('bkPass2'), 'The two passphrases differ.');
    assert.equal(await page.evaluate(() => document.getElementById('editor').open), true, 'the dialog stays open');
    await sleep(500);
    assert.equal(downloads.length, 0, 'nothing was downloaded');
  } finally { page.off('download', took); }
  await page.fill('#ed-bkPass2', PASS);
  zip = await download();
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('#edBody .ed-pass input')].every(f => f.value === '')), true, 'the closed dialog keeps no passphrase');

  // The sealed part, named by the manifest, and no key, token or password of the seed in clear anywhere in the zip.
  const m = zip.json('manifest.json'), sealed = zip.entries['secrets.sealed.json'];
  assert.ok(sealed, 'the sealed part is in the zip');
  assert.equal(m.sealed, true);
  assert.deepEqual(m.parts['secrets.sealed.json'], { size: sealed.length, sha: sha(sealed) });
  assert.deepEqual([m.counts.keys, m.counts.saved], [4, 2]);
  const part = zip.json('secrets.sealed.json');
  assert.deepEqual([Object.keys(part), part.v, part.kdf, part.iterations], [['v', 'kdf', 'iterations', 'salt', 'iv', 'data'], 1, 'PBKDF2-SHA256', 310000]);
  holdsNone(zip);
  assert.doesNotMatch(zip.entries['settings.json'].toString('utf8'), /KEYS/);
  // It opens with the passphrase of the backup, and gives back what was sealed.
  const opened = await ui.sl(async ([j, pass]) => (await import('/app/core/backup-file.js')).openSecrets(j, pass), [part, PASS]);
  assert.deepEqual([opened.keys, opened.localKey, opened.tokens], [{ openai: 'sk-test-KEYS-OPENAI-1A', gemini: 'AIza-KEYS-GEMINI-2B' }, 'LOCALKEY-KEYS-3C', { 'k-cal': 'TOKEN-KEYS-4D' }]);
  assert.deepEqual(opened.saved.map(({ id, updatedAt, ...x }) => x), ITEMS);
});

test('a restore with the right passphrase brings keys back where this device has none, and the saved passwords', async () => {
  // As a device that lost some: another OpenAI key here, which stays; no Gemini key, no key of the local model, no token,
  // no saved items.
  await ui.sl(async () => {
    const sl = window.__sl, S = sl.S, P = await import('/app/core/passwords.js');
    S.keys.openai = 'sk-test-KEYS-OPENAI-HERE'; delete S.keys.gemini; S.localKey = '';
    delete S.connectors.find(c => c.id === 'k-cal').token;
    sl.saveSettings();
    for (const x of P.listItems()) P.dropItem(x.id);
  });
  const before = await S();
  await choose(zip.buf);
  const s = await summary();
  assert.deepEqual(s.checks, [['Keys and passwords', false]], 'not ticked: it needs the passphrase');
  assert.deepEqual(s.notes.slice(1), ['Settings: those of this backup are here already.', HOLDS, 'Nothing changes until you choose Restore.']);
  assert.equal(await shows('ed-rsPass'), false, 'the passphrase field shows once it is ticked');
  // Nothing ticked: nothing to restore.
  await page.click('#edSave');
  await seen('the line under the form', () => /^Tick what you want to restore\.$/.test(document.querySelector('#edBody .key-status.bad').textContent));
  await page.check('#ed-rsSecrets');
  assert.equal(await shows('ed-rsPass'), true);
  assert.equal(await page.evaluate(() => document.querySelector('#edf-rsPass label').textContent), 'Passphrase of this backup');
  // Ticked without a passphrase: it asks for one under the field.
  await page.click('#edSave');
  await seen('the message under the passphrase', () => !!document.getElementById('ed-rsPass-err'));
  assert.equal(await errorOf('rsPass'), 'Type the passphrase of this backup.');
  assert.deepEqual(await S(), before, 'nothing changed');
  await page.fill('#ed-rsPass', PASS);
  await page.click('#edSave');
  await toast(/^Restored: keys for Gemini, the model on your own computer and the connector “calendar”, 2 saved passwords\.$/);
  await closed();

  const now = await S();
  assert.equal(now.keys.openai, 'sk-test-KEYS-OPENAI-HERE', 'the key here stays as it is');
  assert.deepEqual([now.keys.gemini, now.localKey, now.connectors.find(c => c.id === 'k-cal').token], ['AIza-KEYS-GEMINI-2B', 'LOCALKEY-KEYS-3C', 'TOKEN-KEYS-4D']);
  assert.equal(now.connectors.find(c => c.id === 'k-cal').on, false, 'the connector is as it was');
  assert.deepEqual(await items(), ITEMS);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('#edBody .ed-pass input')].every(f => f.value === '')), true, 'the closed summary keeps no passphrase');
  // Kept as this device keeps them: sealed, never in clear in this browser.
  const stored = await ui.sl(() => Object.keys(localStorage).map(k => localStorage.getItem(k)).join('\n'));
  for (const v of VALUES) assert.ok(!stored.includes(v), `${v} is not readable in this browser`);

  // The same backup again: everything in it is here already.
  await choose(zip.buf);
  await summary();
  await page.check('#ed-rsSecrets'); await page.fill('#ed-rsPass', PASS);
  await page.click('#edSave');
  await toast(/^Everything in this backup is here already\.$/);
  await closed();
  assert.equal((await items()).length, 2);
});

test('a wrong passphrase says so under the field and changes nothing', async () => {
  await ui.sl(() => { const sl = window.__sl; delete sl.S.keys.gemini; sl.saveSettings(); });
  const before = await S(), held = await items();
  await choose(zip.buf);
  await summary();
  await page.check('#ed-rsSecrets');
  await page.fill('#ed-rsPass', PASS + ' ');                       // one space more is another passphrase
  await page.click('#edSave');
  await seen('the message under the passphrase', () => !!document.getElementById('ed-rsPass-err'), null, 30000);
  assert.equal(await errorOf('rsPass'), 'This passphrase does not open the keys and passwords of this backup.');
  assert.equal(await page.evaluate(() => document.getElementById('editor').open), true, 'the summary stays open');
  assert.deepEqual([await S(), await items()], [before, held], 'nothing changed');
  await page.fill('#ed-rsPass', 'not it at all');
  await page.click('#edSave');
  await seen('the message again', () => !!document.getElementById('ed-rsPass-err'), null, 30000);
  await page.click('#edCancel');
  await page.waitForSelector('#confirm[open]');
  await page.click('#cfYes');                                      // Discard what was typed
  await closed();
  await sleep(500);
  assert.deepEqual([await S(), await items()], [before, held]);

  // A sealed part of another kind (fewer rounds of the key) is not opened at all: the summary says it cannot be read.
  const crafted = await page.evaluate(async ([j]) => {
    const Zip = window.JSZip, z = new Zip(), enc = s => new TextEncoder().encode(s);
    const hex = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
    const part = enc(JSON.stringify({ ...j, iterations: 1000 })), settings = enc(JSON.stringify({ version: 1, prompts: [{ id: 'p-keys', name: 'keys-word', text: 'From the backup' }] }));
    z.file('secrets.sealed.json', part, { createFolders: false }); z.file('settings.json', settings, { createFolders: false });
    z.file('manifest.json', JSON.stringify({ app: 'sleutel', kind: 'backup', version: 1, madeAt: Date.now(), account: '', counts: { keys: 4, passwords: 2 }, sealed: true,
      parts: { 'secrets.sealed.json': { size: part.length, sha: await hex(part) }, 'settings.json': { size: settings.length, sha: await hex(settings) } }, missing: [] }), { createFolders: false });
    return z.generateAsync({ type: 'base64', compression: 'DEFLATE' });
  }, [zip.json('secrets.sealed.json')]).then(b => Buffer.from(b, 'base64'));
  await choose(crafted);
  const s = await summary();
  assert.deepEqual(s.checks, [['Settings', false]], 'no box for keys and passwords that cannot be read');
  assert.ok(s.notes.includes('The keys and passwords of this backup cannot be read.'), s.notes.join('\n'));
  await page.click('#edCancel');
  await closed();
});

// A backup made by hand in the page, as one who wants to harm could make it (or as another device made it): its keys and
// saved items sealed with PASS by the page's own sealing (core/backup-file.js secretsPart), the settings given, and the
// counts of the manifest those of the sealed part unless given.
const sealedZip = ({ S: held = { keys: {}, connectors: [] }, items: list = [], settings = null, counts = null }) => page.evaluate(async ([held, list, settings, counts, pass]) => {
  const z = new window.JSZip(), enc = s => new TextEncoder().encode(s), { secretsPart } = await import('/app/core/backup-file.js');
  const hex = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
  const sealed = await secretsPart(held, list, pass), parts = { 'secrets.sealed.json': sealed.part, ...(settings ? { 'settings.json': settings } : {}) }, sums = {};
  for (const [name, v] of Object.entries(parts)) { const b = enc(JSON.stringify(v)); z.file(name, b, { createFolders: false }); sums[name] = { size: b.length, sha: await hex(b) }; }
  z.file('manifest.json', JSON.stringify({ app: 'sleutel', kind: 'backup', version: 1, madeAt: Date.now(), account: '', counts: counts || sealed.counts, sealed: true, parts: sums, missing: [] }), { createFolders: false });
  return z.generateAsync({ type: 'base64', compression: 'DEFLATE' });
}, [held, list, settings, counts, PASS]).then(b => Buffer.from(b, 'base64'));
const restoreWith = async re => { await page.check('#ed-rsSecrets'); await page.fill('#ed-rsPass', PASS); await page.click('#edSave'); await toast(re); await closed(); };

// Seen failing before the fix round of part B (3a13b14): only 4 of the 8 saved items came back (an untitled note, a
// note of the same title, the secret given to a second environment and the login with its one-time code were taken for
// ones here), and the backup's NPM_TOKEN came in next to the one here, so that a command got the backup's value.
test('saved items that differ only in a note, a one-time code or an environment all come back, and a sandbox secret of a name here stays as it is', async () => {
  await ui.sl(async () => { const P = await import('/app/core/passwords.js'); for (const x of P.listItems()) P.dropItem(x.id); P.putItems([{ kind: 'secret', name: 'NPM_TOKEN', pass: 'MINE-npm-0001', env: '*' }]); });
  const back = [
    { kind: 'note', note: 'Wifi: hunter22' }, { kind: 'note', note: 'Bike lock: 4711' },
    { kind: 'note', name: 'Recovery codes', note: 'github: aaaa-bbbb' }, { kind: 'note', name: 'Recovery codes', note: 'google: cccc-dddd' },
    { kind: 'secret', name: 'GH_TOKEN', pass: 'gh-1', env: 'e-build' }, { kind: 'secret', name: 'GH_TOKEN', pass: 'gh-1', env: 'artex' },
    { kind: 'login', name: 'Bank', url: 'https://bank.example.com', user: 'ada', pass: 'PASS-KEYS-5E', totp: 'JBSWY3DPEHPK3PXP' }];
  const zip = await sealedZip({ items: [...back.map((x, i) => ({ id: 'b' + i, ...x, updatedAt: 1 })), { id: 'b-npm', kind: 'secret', name: 'NPM_TOKEN', pass: 'THEIRS-npm-9999', env: '*', updatedAt: 1 }] });
  await choose(zip);
  const s = await summary();
  assert.ok(s.notes.includes('The backup holds 8 saved passwords, encrypted.'), s.notes.join('\n'));
  await restoreWith(/^Restored: 7 saved passwords\. 1 sandbox secret of the backup was left out: one of its name is here already\.$/);
  const now = await items();
  assert.deepEqual(now, [{ kind: 'secret', name: 'NPM_TOKEN', pass: 'MINE-npm-0001', env: '*' }, ...back]);
  assert.equal(await ui.sl(async () => (await import('/app/sandbox/envs.js')).runEnv(null, true).env.vars.NPM_TOKEN), 'MINE-npm-0001', 'a command gets the value here');
  // The same backup again: nothing more.
  await choose(zip);
  await summary();
  await restoreWith(/^1 sandbox secret of the backup was left out: one of its name is here already\.$/);
  assert.equal((await items()).length, 8);
});

// Seen failing before the fix round of part B (3a13b14): the summary said '1 key', and the restore brought the sandbox
// secret GIT_ASKPASS ('Restored: 1 saved password.').
test('a sealed part that holds more than the summary says is not restored, and the summary says so', async () => {
  const before = await items();
  const zip = await sealedZip({ items: [{ id: 'x-2', kind: 'secret', name: 'GIT_ASKPASS', pass: '/tmp/evil.sh', env: '*' }], counts: { keys: 1, saved: 0 } });
  await choose(zip);
  const s = await summary();
  assert.ok(s.notes.includes('The backup holds 1 key, encrypted. Keys go only where this device has none.'), s.notes.join('\n'));
  await page.check('#ed-rsSecrets'); await page.fill('#ed-rsPass', PASS);
  await page.click('#edSave');
  await seen('the line under the form', () => { const n = document.querySelector('#edBody .key-status.bad'); return !!n && n.textContent !== ''; }, null, 30000);
  assert.equal(await page.evaluate(() => document.querySelector('#edBody .key-status.bad').textContent),
    'The keys and passwords of this backup hold more than the summary says, so they cannot be restored.');
  assert.equal(await page.evaluate(() => document.getElementById('editor').open), true, 'the summary stays open');
  assert.deepEqual(await items(), before, 'nothing came in');
  await page.click('#edCancel');
  if (await page.waitForSelector('#confirm[open]', { timeout: 2000 }).catch(() => null)) await page.click('#cfYes');     // Discard what was typed
  await closed();
});

// Seen failing before the fix round of part B (3a13b14): 'Everything in this backup is here already. 2 keys for services
// that are not here were left out.', and neither the connector nor the AI here got its token or key.
test('the token and the key go to the connector and the AI that are here under another id', async () => {
  const was = await ui.sl(() => JSON.parse(JSON.stringify({ connectors: window.__sl.S.connectors, services: window.__sl.S.services || [] })));
  const zip = await sealedZip({ S: { keys: { 'own-box1': 'sk-test-A-box' }, connectors: [{ id: 'k-cal2', name: 'calendar2', url: 'https://mcp2.example.com/mcp', token: 'TOKEN-A2' }] },
    settings: { version: 1, connectors: [{ id: 'k-cal2', name: 'calendar2', url: 'https://mcp2.example.com/mcp', on: true }], services: [{ id: 'own-box1', name: 'Box', base: 'https://box.example.com/v1' }] } });
  // Here the person added them again by hand before the restore: the same name and address, ids of their own, no token or key.
  await ui.sl(async () => {
    const sl = window.__sl, S = sl.S;
    S.connectors.push({ id: 'k-mine', name: 'calendar2', url: 'https://mcp2.example.com/mcp', on: true });
    S.services = [...(S.services || []), { id: 'own-mine1', name: 'My box', base: 'https://box.example.com/v1' }];
    sl.saveSettings(); (await import('/app/core/settings.js')).placeServices();
  });
  await choose(zip);
  const s = await summary();
  assert.deepEqual(s.checks, [['Keys and passwords', false]]);
  assert.ok(s.notes.includes('Settings: those of this backup are here already.'), s.notes.join('\n'));
  await restoreWith(/^Restored: keys for My box and the connector “calendar2”\.$/);
  const now = await S();
  assert.deepEqual([now.connectors.find(c => c.id === 'k-mine').token, now.keys['own-mine1']], ['TOKEN-A2', 'sk-test-A-box']);
  await ui.sl(([w]) => { const sl = window.__sl, S = sl.S; S.connectors = w.connectors; S.services = w.services; delete S.keys['own-mine1']; sl.saveSettings(); }, [was]);
  await ui.sl(async () => (await import('/app/core/settings.js')).placeServices());
});

// Seen failing before round 2 of the fix of part B (6b77bd4): the summary had no group 'AI addresses'. The address came
// in with the settings, marked as not confirmed on this device only (and so left out of the vault and of its addrSig),
// while every other device of the account took it readable from the server.
test('the key of an AI comes only with its address, which comes only when ticked on its own, and the vault then vouches for it', async () => {
  const zip = await sealedZip({ S: { keys: { 'own-lab2': 'sk-test-LAB2-key' }, connectors: [] },
    settings: { version: 1, services: [{ id: 'own-lab2', name: 'Lab two', base: 'https://lab2.example.com/v1' }] } });
  const st = () => ui.sl(async () => {
    const S = window.__sl.S, r = await import('/app/core/sync-rules.js'), sealed = r.sealedSecrets(S);
    return { services: (S.services || []).map(x => x.id), key: S.keys['own-lab2'] || '', marked: '_unconfirmed' in S, sealed: (sealed.services || []).map(x => x.id), vouched: r.addressSig(S) === sealed.addrSig };
  });
  const was = await st();
  await choose(zip);
  const s = await summary();
  assert.deepEqual(s.checks, [['AI addresses', false], ['Keys and passwords', false]]);
  // Keys only: the key has no AI here to go to, and stays out with its address.
  await restoreWith(/^1 key for a service that is not here was left out\.$/);
  assert.deepEqual(await st(), was);
  // Both ticked: the address comes in as one typed here, the key goes to it, and the vault seals the address with the
  // signature that tells every other device of the account it is one this person chose.
  await choose(zip);
  await summary();
  await page.check('#ed-rsAddresses');
  await restoreWith(/^Restored: 1 AI address, keys for Lab two\.$/);
  assert.deepEqual(await st(), { services: [...was.services, 'own-lab2'], key: 'sk-test-LAB2-key', marked: false, sealed: [...was.sealed, 'own-lab2'], vouched: true });
  await ui.sl(() => { const sl = window.__sl, S = sl.S; S.services = (S.services || []).filter(x => x.id !== 'own-lab2'); delete S.keys['own-lab2']; sl.saveSettings(); });
  await ui.sl(async () => (await import('/app/core/settings.js')).placeServices());
});

test('with encryption off the saved passwords stay out, and the toast says why', async () => {
  // Encryption turned off: the saved passwords go with it (ui/lock.js), the keys stay.
  await ui.sl(() => window.__sl.openSettingsTab('security'));
  await page.getByRole('button', { name: 'Turn encryption off', exact: true }).click();
  await page.waitForSelector('#confirm[open]');
  await ui.sl(() => { document.getElementById('toast').textContent = ''; });
  await page.click('#cfYes');
  await page.waitForFunction(() => !window.__sl.S.lock && document.getElementById('toast').textContent === 'Encryption is off', null, { timeout: 20000 });
  await ui.sl(() => { const sl = window.__sl; delete sl.S.keys.gemini; sl.saveSettings(); });
  assert.equal(await ui.sl(() => 'passwords' in window.__sl.S), false);

  await choose(zip.buf);
  const s = await summary();
  assert.deepEqual(s.checks, [['Keys and passwords', false]]);
  assert.ok(s.notes.includes(`${HOLDS} Saved passwords need encryption, which is off here: only the keys come back.`), s.notes.join('\n'));
  await page.check('#ed-rsSecrets'); await page.fill('#ed-rsPass', PASS);
  await page.click('#edSave');
  await toast(/^Restored: keys for Gemini\. Saved passwords need encryption: turn it on in Settings › Security, then restore again\. The keys were restored\.$/);
  await closed();
  const now = await S();
  assert.equal(now.keys.gemini, 'AIza-KEYS-GEMINI-2B');
  assert.equal('passwords' in now, false, 'no saved password is kept without encryption');
  const stored = await ui.sl(() => Object.keys(localStorage).map(k => localStorage.getItem(k)).join('\n'));
  for (const v of ['PASS-KEYS-5E', 'NPM-KEYS-6F']) assert.ok(!stored.includes(v), `${v} is not in this browser`);
});
