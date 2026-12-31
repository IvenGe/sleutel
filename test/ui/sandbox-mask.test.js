'use strict';
// The privacy mask and the sandbox computer (sandbox/tool.js, features/python.js runFiles): what the mask keeps from the
// service (pictures, PDFs without readable text, files that are not text) stays out of the sandbox too, as a command
// could print it back to the model; the model is told which files, and why. The files that do go are masked as the
// service sees them: a text file, and a PDF whose text was read on this device as that text, hold the placeholders, also
// in their names, and the model is told the name a file has there. Commands run as the service wrote them, with the
// placeholders: what they print, in whatever form (base64, a hash), holds no private value the service did not get as a
// placeholder. The step shows the real values, and says that the command ran with placeholders; the model is told so
// too. A file a command leaves downloads with the real values. These tests need a sandbox runner:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sandbox-mask.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const crypto = require('crypto');
const { stack, open, done } = require('./lib');

const skip = process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner (SLEUTEL_RUNNER_URL) to test against';
let app, ui, page;
const runs = [];      // what the page asked the sandbox on the server to run
const fetched = [];   // the paths of the files it fetched from there
before(async () => {
  if (skip) return;
  app = await stack(); ui = await open(app); page = ui.page;
  page.on('request', r => { if (/\/api\/sandbox\/run$/.test(r.url())) runs.push(r.postDataJSON()); if (/\/api\/sandbox\/file$/.test(r.url())) fetched.push(r.postDataJSON().path); });
  await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.sl(() => { const S = window.__sl.S; S.sandbox.on = true; S.sandbox.approve = 'never'; S.autoTitle = false; window.__sl.saveSettings(); window.__sl.renderModes(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// A PDF of one page with these lines of text (none: a page without text, as a scan is).
function pdf(lines) {
  const stream = 'BT /F1 12 Tf 50 750 Td 14 TL ' + lines.map(l => `(${l.replace(/[\\()]/g, '\\$&')}) Tj T*`).join(' ') + ' ET';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + at.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const sent = () => app.model.requests.filter(r => r.stream);
const results = () => sent().pop().results;                       // what the model got back from the last round of commands
const ok = out => `exit code: 0\n--- stdout ---\n${out}\n--- stderr ---\n`;
// Sends a message and waits until its reply has ended, however it ended.
async function ask(text) {
  const n = await page.locator('.msg-assistant').count();
  await ui.say(text);
  await page.waitForFunction(k => document.querySelectorAll('.msg-assistant').length > k, n, { polling: 50 });
  await page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .live-dot, #thread .waiting'), null, { timeout: 90000, polling: 50 });
}
const notes = () => page.locator('.msg-assistant').last().locator('.cmd-note').allTextContents();
// The command steps of the last reply as the screen shows them: the command, what it printed, and its note.
const shownSteps = () => page.locator('.msg-assistant').last().evaluate(m => [...m.querySelectorAll('.step')].filter(s => s.querySelector('.cmd-in')).map(s => {
  const t = q => { const x = s.querySelector(q); return x ? x.textContent : ''; };
  return { command: t('.cmd-in'), output: t('.cmd-body pre:not(.cmd-in)'), note: t('.cmd-note') };
}));
// What the step of a command that ran with placeholders says, and what the model is told about it.
const PLACEHOLDERS = 'Ran with placeholders for private values (privacy mask). Turn the mask off for a command that needs the real values.';
const HINT = '- The privacy mask is on: commands run exactly as you write them, placeholders included, and the files in /workspace/data hold placeholders where the user\'s files hold private values. Work with the placeholders. A text file you save in /workspace/out reaches the user with the real values; any other file (Excel, Word, PDF, a picture, an archive) keeps the placeholders. If a task needs a real value, or such a file, tell the user to turn the privacy mask off. The files in /workspace/data are put there again when the privacy mask is turned on or off, so do not change them in place: save changed copies in /workspace or /workspace/out.';
// What the question before a command says when the command runs with placeholders.
const ASKS_PLACEHOLDERS = 'It runs with placeholders for private values (privacy mask), not with the real values shown here.';
const system = r => { const s = r.body.system; return Array.isArray(s) ? s.map(x => (x && x.text) || '').join('\n') : String(s || ''); };
const maskIs = on => page.waitForFunction(v => !!window.__sl.S.mask.on === v, on);
const text = f => Buffer.from(f.b64, 'base64').toString();                       // a file as it went to the sandbox
const b64 = s => Buffer.from(s).toString('base64');
const chips = n => page.waitForFunction(k => document.querySelectorAll('#chips .chip').length === k, n);
// Words to always hide (Settings › Modes › Privacy mask): here the names the mask knows, as no local model looks for them.
const hide = list => ui.sl(w => { const sl = window.__sl; sl.S.mask.words = w; sl.saveSettings(); }, list);
// The files a command left, as the list under the reply names them, and one of them as it downloads.
const offered = () => page.locator('.msg-assistant').last().locator('.sbx-files button');
async function download(name) {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), offered().filter({ hasText: name }).click()]);
  return { name: d.suggestedFilename(), bytes: fs.readFileSync(await d.path()) };
}

// The mask, from the + menu.
async function maskOn() {
  await page.click('#attach');
  await page.locator('.menu button', { hasText: 'Privacy mask' }).first().click();
  await page.locator('.menu button', { hasText: 'Hide names, companies' }).click();
  await page.keyboard.press('Escape');
  await maskIs(true);
}
async function maskOff() {
  await page.getByRole('button', { name: 'Turn off Privacy mask', exact: true }).click();
  await maskIs(false);
}

test('with the mask on, a picture attached to the chat is not in the sandbox, and the result says why', { skip }, async () => {
  await page.click('#newChat');
  await maskOn();
  try {
    await page.setInputFiles('#file', [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('first line\n') }, { name: 'dot.png', mimeType: 'image/png', buffer: PNG }]);
    await page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 2);
    await ask('run: ls /workspace/data');
    assert.deepEqual(runs.pop().files.map(f => f.name), ['notes.txt']);
    assert.deepEqual(results(), ['Note: dot.png is kept out of /workspace/data because of the privacy mask, which cannot mask pictures, PDFs without readable text or files that are not text.\n'
      + ok('notes.txt\n')]);
    assert.deepEqual(await notes(), ['Not in the sandbox because of the privacy mask: dot.png']);
    // Said once: the next command of the chat is not told again.
    await ask('run: ls /workspace/data | wc -l');
    assert.deepEqual(results(), [ok('1\n')]);
    assert.deepEqual(await notes(), []);
  } finally { await maskOff(); }
  // With the mask off the picture goes along with the next command.
  await ask('run: ls /workspace/data');
  assert.deepEqual(runs.pop().files.map(f => f.name), ['dot.png']);
  assert.deepEqual(results(), [ok('dot.png\nnotes.txt\n')]);
});

test('with the mask on, a PDF with text is in the sandbox as its text, a scan is kept out, and a picture sent before is named', { skip }, async () => {
  await page.click('#newChat');
  await page.setInputFiles('#file', [{ name: 'dot.png', mimeType: 'image/png', buffer: PNG }]);
  await page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 1);
  await ask('run: ls /workspace/data');
  assert.deepEqual(runs.pop().files.map(f => f.name), ['dot.png']);
  assert.deepEqual(results(), [ok('dot.png\n')]);
  await maskOn();
  try {
    await page.setInputFiles('#file', [{ name: 'contract.pdf', mimeType: 'application/pdf', buffer: pdf(['Contract between Acme Holding NV and Jan.', 'Contact: jan@voorbeeld.be']) },
      { name: 'scan.pdf', mimeType: 'application/pdf', buffer: pdf([]) }]);
    await page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 2);
    // The model writes the e-mail address as its placeholder, and the command runs with that placeholder.
    await ask('run: ls /workspace/data; grep -c jan@voorbeeld.be /workspace/data/contract.pdf.txt; grep Contract /workspace/data/contract.pdf.txt');
    const run = runs.pop();
    assert.match(run.command, /^ls \/workspace\/data; grep -c ⟦EMAIL-1⟧ /);
    // The text of the PDF is there as the service got it, with the placeholders, so the command finds the address.
    assert.deepEqual(run.files.map(f => [f.name, text(f)]), [['contract.pdf.txt', '--- page 1 ---\nContract between ⟦ORG-1⟧ and Jan.\nContact: ⟦EMAIL-1⟧']]);
    assert.match(sent().slice(-2)[0].said, /grep -c ⟦EMAIL-1⟧ /);                    // as the model got the message
    assert.deepEqual(results(), ['Note: scan.pdf is kept out of /workspace/data because of the privacy mask, which cannot mask pictures, PDFs without readable text or files that are not text.\n'
      + 'Note: dot.png went to /workspace/data before the privacy mask was turned on, and is still there. Leave it alone while the mask is on: it cannot mask what is in it.\n'
      + 'Note: because of the privacy mask, contract.pdf is in /workspace/data only as the text read from it: contract.pdf.txt.\n'
      + ok('contract.pdf.txt\ndot.png\n1\nContract between ⟦ORG-1⟧ and Jan.\n')]);
    assert.deepEqual(await notes(), [PLACEHOLDERS + ' · Not in the sandbox because of the privacy mask: scan.pdf · In the sandbox from before the privacy mask: dot.png · Only as text, because of the privacy mask: contract.pdf']);
    // Said once: the next command of the chat is not told again.
    await ask('run: ls /workspace/data | wc -l');
    assert.deepEqual(results(), [ok('2\n')]);
    assert.deepEqual(await notes(), []);
  } finally { await maskOff(); }
  // With the mask off the PDFs go along as they are.
  await ask('run: ls /workspace/data');
  assert.deepEqual(runs.pop().files.map(f => f.name), ['contract.pdf', 'scan.pdf']);
  assert.deepEqual(results(), [ok('contract.pdf\ncontract.pdf.txt\ndot.png\nscan.pdf\n')]);
});

// A command runs as the service wrote it: a command that prints the placeholder in another form gives the service that
// form of the placeholder, never that of the value (with the real value put in, base64 would hand it out whole).
test('with the mask on, a command that prints a private value in another form gives the service only the placeholder in that form', { skip }, async () => {
  await page.click('#newChat');
  await maskOn();
  const ph = /⟦EMAIL-\d+⟧/;
  app.model.script(r => r.stream && !r.results.length && ph.test(r.said) ? { tools: [{ name: 'run_command', input: { command: `echo -n '${ph.exec(r.said)[0]}' | base64`, timeout_seconds: 30 } }] } : null);
  try { await ask('write to sofie.janssens@example.com'); } finally { app.model.script(null); await maskOff(); }
  const away = JSON.stringify(sent().slice(-2).map(r => r.body));
  assert.equal(away.includes(b64('sofie.janssens@example.com')), false, 'the base64 of the address did not go to the service');
  assert.equal(away.includes('sofie.janssens@example.com'), false, 'the address did not go to the service');
  assert.equal(runs.pop().command, "echo -n '⟦EMAIL-1⟧' | base64");
  assert.deepEqual(results(), [ok(b64('⟦EMAIL-1⟧') + '\n')]);
});

// The model knows that its commands get the placeholders, so it works with them, and tells the person when a task
// needs a real value. Without the mask, or for a local model on this device, commands get the real values: no such line.
test('with the mask on the model is told that commands run with placeholders, and not with the mask off', { skip }, async () => {
  await page.click('#newChat');
  await maskOn();
  let local;
  try {
    await ask('say: Hello.');
    local = await page.evaluate(() => window.__sl.sandboxHint(window.__sl.current(), 'local'));
  } finally { await maskOff(); }
  const on = system(sent().pop());
  assert.ok(on.includes('# Your sandbox computer\n'), 'the request tells the model about its sandbox');
  assert.ok(on.slice(on.indexOf('# Your sandbox computer')).split('\n').includes(HINT), 'the hint says that commands run with placeholders');
  assert.equal(local.includes('placeholders'), false, 'a local model is not told about placeholders');
  await ask('say: Hello again.');
  const off = system(sent().pop());
  assert.ok(off.includes('# Your sandbox computer\n'));
  assert.equal(off.includes('placeholders included'), false, 'with the mask off the model is not told about placeholders');
});

test('the step of a command under the mask says that it ran with placeholders', { skip }, async () => {
  await page.click('#newChat');
  await maskOn();
  try {
    await ask('run: echo to jan@voorbeeld.be');
    assert.equal(runs.pop().command, 'echo to ⟦EMAIL-1⟧');
    assert.deepEqual(results(), [ok('to ⟦EMAIL-1⟧\n')]);
    // The step shows the real values, and says why the command did not get them.
    assert.deepEqual(await shownSteps(), [{ command: '$ echo to jan@voorbeeld.be', output: 'to jan@voorbeeld.be\n', note: PLACEHOLDERS }]);
    // A command without a placeholder ran as it is shown: nothing to say.
    await ask('run: echo plain');
    assert.deepEqual(await shownSteps(), [{ command: '$ echo plain', output: 'plain\n', note: '' }]);
  } finally { await maskOff(); }
  // With the mask off a placeholder from before gets its real value, as before, and the step says nothing about it.
  await ask('run: echo to ⟦EMAIL-1⟧');
  assert.equal(runs.pop().command, 'echo to jan@voorbeeld.be');
  assert.deepEqual(await shownSteps(), [{ command: '$ echo to jan@voorbeeld.be', output: 'to jan@voorbeeld.be\n', note: '' }]);
});

// What is in an attached text file reaches the sandbox only as the service got it: with the placeholders, also in its
// name. A command that prints the files in another form (base64) then gives no private value away. The model is told
// the name the file has in /workspace/data, which the sandbox's rule for names makes of the placeholder.
test('with the mask on, an attached text file is in the sandbox with placeholders, also in its name, and the model is told the name', { skip }, async () => {
  await page.click('#newChat');
  await hide(['Sofie Janssens']);
  await maskOn();
  try {
    await page.setInputFiles('#file', [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Call Sofie Janssens at home about the lease.\n') },
      { name: 'Sofie Janssens.txt', mimeType: 'text/plain', buffer: Buffer.from('Mail sofie@example.com about the lease.\n') }]);
    await chips(2);
    await ask('run: export LC_ALL=C; cd /workspace/data && for f in *; do echo "$f $(base64 -w0 "$f")"; done');
    assert.deepEqual(runs.pop().files.map(f => [f.name, text(f)]), [['notes.txt', 'Call ⟦NAME-1⟧ at home about the lease.\n'], ['_NAME-1_.txt', 'Mail ⟦EMAIL-1⟧ about the lease.\n']]);
    assert.deepEqual(results(), ['Note: because of the privacy mask, ⟦NAME-1⟧.txt is in /workspace/data as _NAME-1_.txt.\n'
      + ok(`_NAME-1_.txt ${b64('Mail ⟦EMAIL-1⟧ about the lease.\n')}\nnotes.txt ${b64('Call ⟦NAME-1⟧ at home about the lease.\n')}\n`)]);
    // Nothing that went to the service holds a private value, written out or in base64.
    const away = JSON.stringify(sent().slice(-2).map(r => r.body)), decoded = (away.match(/[A-Za-z0-9+/]{16,}={0,2}/g) || []).map(w => Buffer.from(w, 'base64').toString());
    assert.deepEqual([away, ...decoded].filter(t => /Sofie|Janssens|sofie@example\.com/.test(t)), []);
    assert.deepEqual(await notes(), ['In the sandbox as _NAME-1_.txt: Sofie Janssens.txt']);
    // Said once: the next command of the chat is not told again.
    await ask('run: ls /workspace/data | wc -l');
    assert.deepEqual(results(), [ok('2\n')]);
    assert.deepEqual(await notes(), []);
  } finally { await maskOff(); await hide([]); }
});

// A file that went to the sandbox before the mask was on is there under its own name. Under the mask it goes again with
// the name the mask gives it, and the copy from before stays, as no upload takes its place: the model and the step say
// so, as they do for a picture sent before.
test('a text file sent before the mask under a name the mask changes is named in the note about what stays from before the mask', { skip }, async () => {
  await page.click('#newChat');
  await page.setInputFiles('#file', [{ name: 'Sofie Janssens.txt', mimeType: 'text/plain', buffer: Buffer.from('Call her at home.\n') }]);
  await chips(1);
  await ask('run: ls /workspace/data');
  assert.deepEqual(runs.pop().files.map(f => f.name), ['Sofie Janssens.txt']);
  await hide(['Sofie Janssens']);
  await maskOn();
  try {
    await ask('run: LC_ALL=C ls /workspace/data');
    assert.deepEqual(runs.pop().files.map(f => [f.name, text(f)]), [['_NAME-1_.txt', 'Call her at home.\n']]);
    assert.deepEqual(results(), ['Note: ⟦NAME-1⟧.txt went to /workspace/data before the privacy mask was turned on, and is still there. Leave it alone while the mask is on: it cannot mask what is in it.\n'
      + 'Note: because of the privacy mask, ⟦NAME-1⟧.txt is in /workspace/data as _NAME-1_.txt.\n'
      + ok('⟦NAME-1⟧.txt\n_NAME-1_.txt\n')]);
    assert.deepEqual(await notes(), ['In the sandbox from before the privacy mask: Sofie Janssens.txt · In the sandbox as _NAME-1_.txt: Sofie Janssens.txt']);
  } finally { await maskOff(); await hide([]); }
});

// Under the mask a command writes the placeholders it ran with into its files, and into their names, as the service
// wrote them (⟦NAME-1⟧) or as the sandbox's rule for names made them (_NAME-1_). The list under the reply names them, and
// they download, with the real values, also once the mask is off. A file that is not text downloads as it is.
test('a file a command writes with a placeholder downloads with the real value and name', { skip }, async () => {
  await page.click('#newChat');
  await hide(['Sofie Janssens']);
  await maskOn();
  try {
    await ask('run: mkdir -p /workspace/out && cd /workspace/out && echo "Dear Sofie Janssens," > "letter Sofie Janssens.txt" && echo "for Sofie Janssens" > _NAME-1_.txt && printf "\\377 Sofie Janssens" > raw.bin && echo "no name here" > plain.txt');
    assert.equal(runs.pop().command, 'mkdir -p /workspace/out && cd /workspace/out && echo "Dear ⟦NAME-1⟧," > "letter ⟦NAME-1⟧.txt" && echo "for ⟦NAME-1⟧" > _NAME-1_.txt && printf "\\377 ⟦NAME-1⟧" > raw.bin && echo "no name here" > plain.txt');
    assert.deepEqual((await offered().allInnerTexts()).map(t => t.trim()).sort(), ['Sofie Janssens.txt (1 KB)', 'letter Sofie Janssens.txt (1 KB)', 'plain.txt (1 KB)', 'raw.bin (1 KB)']);
    fetched.length = 0;
    assert.deepEqual(await download('letter Sofie Janssens.txt'), { name: 'letter Sofie Janssens.txt', bytes: Buffer.from('Dear Sofie Janssens,\n') });
    assert.deepEqual(await download(/^\s*Sofie Janssens\.txt/), { name: 'Sofie Janssens.txt', bytes: Buffer.from('for Sofie Janssens\n') });
    assert.deepEqual(await download('raw.bin'), { name: 'raw.bin', bytes: Buffer.concat([Buffer.from([0xff]), Buffer.from(' ⟦NAME-1⟧')]) });
    assert.deepEqual(await download('plain.txt'), { name: 'plain.txt', bytes: Buffer.from('no name here\n') });
    // The page fetched each file by its name in the sandbox.
    assert.deepEqual(fetched, ['letter ⟦NAME-1⟧.txt', '_NAME-1_.txt', 'raw.bin', 'plain.txt']);
  } finally { await maskOff(); }
  try {
    assert.deepEqual(await download('letter Sofie Janssens.txt'), { name: 'letter Sofie Janssens.txt', bytes: Buffer.from('Dear Sofie Janssens,\n') });
  } finally { await hide([]); }
});

// A text masked before the mask knew a name holds that name. Once the mask has learnt it, the file is masked again and
// goes to the sandbox again in place of the copy there; while nothing changes it does not go again. With the mask off
// the file goes as it is, in place of the masked copy.
test('a file masked again after the mask learnt a new name goes to the sandbox again', { skip }, async () => {
  await page.click('#newChat');
  await maskOn();
  try {
    await page.setInputFiles('#file', [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Call Sofie Janssens at home.\n') }]);
    await chips(1);
    await ask('run: cat /workspace/data/notes.txt');
    assert.deepEqual(runs.pop().files.map(f => [f.name, text(f)]), [['notes.txt', 'Call Sofie Janssens at home.\n']]);
    await hide(['Sofie Janssens']);                  // the mask learns the name
    await ask('run: cat /workspace/data/notes.txt');
    assert.deepEqual(runs.pop().files.map(f => [f.name, text(f)]), [['notes.txt', 'Call ⟦NAME-1⟧ at home.\n']]);
    assert.deepEqual(results(), [ok('Call ⟦NAME-1⟧ at home.\n')]);
    await ask('run: cat /workspace/data/notes.txt');
    assert.deepEqual(runs.pop().files, []);
  } finally { await maskOff(); await hide([]); }
  await ask('run: cat /workspace/data/notes.txt');
  assert.deepEqual(runs.pop().files.map(f => [f.name, text(f)]), [['notes.txt', 'Call Sofie Janssens at home.\n']]);
  assert.deepEqual(results(), [ok('Call Sofie Janssens at home.\n')]);
});

// The sandbox's rule for names takes letters such as ë out of a name, and the mask would no longer find the name in what
// that leaves: the name is masked first, as it was attached.
test('with the mask on, a file named after a person with letters the sandbox replaces is there under its placeholder', { skip }, async () => {
  await page.click('#newChat');
  await hide(['Zoë Lefèvre']);
  await maskOn();
  try {
    await page.setInputFiles('#file', [{ name: 'Zoë Lefèvre.txt', mimeType: 'text/plain', buffer: Buffer.from('Call Zoë Lefèvre at home.\n') }]);
    await chips(1);
    await ask('run: LC_ALL=C ls /workspace/data');
    assert.deepEqual(runs.pop().files.map(f => [f.name, text(f)]), [['_NAME-1_.txt', 'Call ⟦NAME-1⟧ at home.\n']]);
    assert.deepEqual(results(), ['Note: because of the privacy mask, ⟦NAME-1⟧.txt is in /workspace/data as _NAME-1_.txt.\n' + ok('_NAME-1_.txt\n')]);
    assert.deepEqual(await notes(), ['In the sandbox as _NAME-1_.txt: Zoë Lefèvre.txt']);
  } finally { await maskOff(); await hide([]); }
});

// A name with an e-mail address in it: the address pattern would take its extension (.txt) as part of the address, and
// tools that go by the extension would miss the file. The extension stays; the rest of the name is masked.
test('with the mask on, a file named with an e-mail address keeps its extension in the sandbox', { skip }, async () => {
  await page.click('#newChat');
  await maskOn();
  try {
    await page.setInputFiles('#file', [{ name: 'mail jan@voorbeeld.be.txt', mimeType: 'text/plain', buffer: Buffer.from('write to jan@voorbeeld.be\n') }]);
    await chips(1);
    await ask('run: LC_ALL=C ls /workspace/data');
    assert.deepEqual(runs.pop().files.map(f => [f.name, text(f)]), [['mail _EMAIL-2_.txt', 'write to ⟦EMAIL-2⟧\n']]);
    assert.deepEqual(await notes(), ['In the sandbox as mail _EMAIL-2_.txt: mail jan@voorbeeld.be.txt']);
  } finally { await maskOff(); }
});

// A known name glued to the words around it, as file names and codes write it (OfferteJanssens, JanssensBV), is hidden
// too: the file is in the sandbox under its placeholder, what it holds is masked the same way, and nothing the service
// gets back from a command on it holds the name.
test('with the mask on, a file named with a known name glued to other words is there under its placeholder', { skip }, async () => {
  await page.click('#newChat');
  await hide(['Janssens']);
  await maskOn();
  try {
    await page.setInputFiles('#file', [{ name: 'OfferteJanssens.txt', mimeType: 'text/plain', buffer: Buffer.from('Offer for Janssens.\nsee OfferteJanssens2024 and JanssensBV\n') }]);
    await chips(1);
    const n = sent().length;
    await ask('run: LC_ALL=C ls /workspace/data; cat /workspace/data/*');
    assert.deepEqual(runs.pop().files.map(f => [f.name, text(f)]), [['Offerte_NAME-1_.txt', 'Offer for ⟦NAME-1⟧.\nsee Offerte⟦NAME-1⟧2024 and ⟦NAME-1⟧BV\n']]);
    assert.deepEqual(results(), ['Note: because of the privacy mask, Offerte⟦NAME-1⟧.txt is in /workspace/data as Offerte_NAME-1_.txt.\n'
      + ok('Offerte_NAME-1_.txt\nOffer for ⟦NAME-1⟧.\nsee Offerte⟦NAME-1⟧2024 and ⟦NAME-1⟧BV\n')]);
    assert.deepEqual(JSON.stringify(sent().slice(n).map(r => r.body)).match(/.{0,30}Janssens.{0,10}/g), null);
    assert.deepEqual(await notes(), ['In the sandbox as Offerte_NAME-1_.txt: OfferteJanssens.txt']);
  } finally { await maskOff(); await hide([]); }
});

// The names and contents of the files in a tar archive, as tar reads them: a header of 512 bytes (the name at 0, the
// size in octal at 124), then the contents in blocks of 512.
function tarFiles(buf) {
  const out = [], field = (h, at, n) => h.subarray(at, at + n).toString('latin1').replace(/\0[\s\S]*$/, '').trim();
  for (let at = 0; at + 512 <= buf.length;) {
    const h = buf.subarray(at, at + 512);
    if (h.every(b => b === 0)) break;
    const size = parseInt(field(h, 124, 12), 8);
    if (!(size >= 0)) { out.push(['(no header)', '']); break; }
    out.push([field(h, 0, 100), buf.subarray(at + 512, at + 512 + size).toString()]);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
// A tar of text files is valid UTF-8 (its headers are ASCII, its padding NUL bytes): putting the real values into it
// would make its sizes no longer fit. A file with a NUL byte is no text, so it downloads as the sandbox has it. The name
// glued to the escape \0 in the command is hidden as well: the file holds its placeholder.
test('under the mask, a tar of text files and a file with a NUL byte download byte for byte', { skip }, async () => {
  await page.click('#newChat');
  await hide(['Sofie Janssens']);
  await maskOn();
  try {
    await ask('run: mkdir -p /workspace/out && cd /workspace/out && printf "Dear Sofie Janssens\\n" > a.txt && printf "second file\\n" > b.txt && tar cf pack.tar a.txt b.txt && rm a.txt b.txt && printf "a\\0Sofie Janssens" > nul.dat && sha256sum pack.tar nul.dat');
    assert.ok(runs.pop().command.includes('printf "a\\0⟦NAME-1⟧" > nul.dat'), 'the name after the escape runs as its placeholder');
    const [hashes] = (await shownSteps()).map(s => s.output);
    const tar = await download('pack.tar'), nul = await download('nul.dat');
    assert.deepEqual(tarFiles(tar.bytes), [['a.txt', 'Dear ⟦NAME-1⟧\n'], ['b.txt', 'second file\n']]);
    assert.deepEqual(nul.bytes, Buffer.concat([Buffer.from('a\0'), Buffer.from('⟦NAME-1⟧')]));
    assert.equal(hashes, `${sha(tar.bytes)}  pack.tar\n${sha(nul.bytes)}  nul.dat\n`, 'both files are as the sandbox has them');
  } finally { await maskOff(); await hide([]); }
});

// JSON as Python and pandas write it by default holds a placeholder as \u27e6NAME-1\u27e7, XML and HTML can hold it as
// &#10214;NAME-1&#10215;: those come back with the real value too, written the way the file writes text. A placeholder
// the chat does not know stays as it is.
test('under the mask, a JSON or XML file that writes a placeholder escaped downloads with the real value', { skip }, async () => {
  await page.click('#newChat');
  await hide(['Sofie Janssens', 'Smith & Jones']);
  await maskOn();
  try {
    await ask('run: mkdir -p /workspace/out && cd /workspace/out && python3 -c "import json; json.dump({\'name\': \'Sofie Janssens\', \'firm\': \'Smith & Jones\', \'other\': \'⟦NAME-9⟧\'}, open(\'people.json\', \'w\'))" && printf \'<t>Sofie Janssens</t>\' | sed \'s/⟦/\\&#10214;/; s/⟧/\\&#10215;/\' > a.xml && printf \'<t>Smith & Jones</t>\' | sed \'s/⟦/\\&#x27E6;/; s/⟧/\\&#x27E7;/\' > b.xml && cat people.json a.xml b.xml');
    assert.match(runs.pop().command, /'name': '⟦NAME-1⟧', 'firm': '⟦NAME-2⟧'/);
    // The model got what the files hold: the placeholders, escaped.
    assert.match(results()[0], /"name": "\\u27e6NAME-1\\u27e7", "firm": "\\u27e6NAME-2\\u27e7"[^\n]*<t>&#10214;NAME-1&#10215;<\/t><t>&#x27E6;NAME-2&#x27E7;<\/t>/);
    assert.deepEqual((await download('people.json')).bytes.toString(), '{"name": "Sofie Janssens", "firm": "Smith & Jones", "other": "\\u27e6NAME-9\\u27e7"}');
    assert.deepEqual((await download('a.xml')).bytes.toString(), '<t>Sofie Janssens</t>');
    assert.deepEqual((await download('b.xml')).bytes.toString(), '<t>Smith &#38; Jones</t>');
  } finally { await maskOff(); await hide([]); }
});

// A chat whose chosen model is the local one on this device: its commands run with the real values (nothing goes to a
// service), so it is not told that they run with placeholders.
test('a chat with the local model under the mask is not told about placeholders, and its commands get the real values', { skip }, async () => {
  await page.click('#newChat');
  await ui.use('local', 'local-test-model');
  await ui.sl(() => { const sl = window.__sl; sl.S.mask.on = true; sl.saveSettings(); sl.renderModes(); });
  await maskIs(true);
  try {
    await ask('run: echo to jan@voorbeeld.be');
    const local = app.model.requests.filter(r => r.stream && r.provider === 'local').pop();
    assert.ok(local, 'the local model got the message');
    const said = JSON.stringify(local.body);
    assert.ok(said.includes('# Your sandbox computer'), 'the local model is told about its sandbox');
    assert.equal(said.includes('privacy mask is on'), false, 'the local model is not told about placeholders');
    assert.equal(runs.pop().command, 'echo to jan@voorbeeld.be');
    assert.deepEqual(await shownSteps(), [{ command: '$ echo to jan@voorbeeld.be', output: 'to jan@voorbeeld.be\n', note: '' }]);
  } finally {
    await ui.sl(() => { const sl = window.__sl; sl.S.mask.on = false; sl.saveSettings(); sl.renderModes(); });
    await maskIs(false);
    await ui.use('anthropic', 'claude-haiku-5-5');
  }
});

// The person approves what runs: when that holds placeholders where the question shows real values, the question says so.
test('under the mask, the question before a command says that it runs with placeholders', { skip }, async () => {
  await page.click('#newChat');
  await ui.sl(() => { const S = window.__sl.S; S.sandbox.approve = 'always'; window.__sl.saveSettings(); });
  const question = async text => {
    const n = await page.locator('.msg-assistant').count();
    await ui.say(text);
    await page.waitForFunction(k => document.querySelectorAll('.msg-assistant').length > k, n, { polling: 50 });
    const q = page.locator('.msg-assistant').last().locator('.cmd-ask');
    await q.waitFor();
    return { lines: await q.locator('.sbx-context').allTextContents(), q };
  };
  const answer = async (q, name) => {
    await q.getByRole('button', { name, exact: true }).click();
    await page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .live-dot, #thread .waiting'), null, { timeout: 90000, polling: 50 });
  };
  await maskOn();
  try {
    const asked = await question('run: echo to jan@voorbeeld.be');
    assert.ok(asked.lines.includes(ASKS_PLACEHOLDERS), `the question says that the command runs with placeholders: ${JSON.stringify(asked.lines)}`);
    await answer(asked.q, 'Run');
    assert.equal(runs.pop().command, 'echo to ⟦EMAIL-1⟧');
    // A command without a placeholder runs as the question shows it: nothing to say.
    const plain = await question('run: echo plain');
    assert.equal(plain.lines.includes(ASKS_PLACEHOLDERS), false);
    await answer(plain.q, 'Skip');
  } finally { await maskOff(); }
  try {
    // With the mask off a placeholder from before gets its real value, as the question shows.
    const off = await question('run: echo to ⟦EMAIL-1⟧');
    assert.equal(off.lines.includes(ASKS_PLACEHOLDERS), false);
    await answer(off.q, 'Run');
    assert.equal(runs.pop().command, 'echo to jan@voorbeeld.be');
  } finally { await ui.sl(() => { const S = window.__sl.S; S.sandbox.approve = 'never'; window.__sl.saveSettings(); }); }
});

// A short name repeated often makes a file larger once masked (⟦NAME-1⟧ for Jo): one that only then is over what the
// sandbox takes is not too large as the person attached it, so the model and the step say why it stays out.
test('under the mask, a text file that is too large for the sandbox only once masked is named as such', { skip }, async () => {
  await page.click('#newChat');
  await hide(['Jo']);
  await maskOn();
  try {
    await page.setInputFiles('#file', [{ name: 'grows.txt', mimeType: 'text/plain', buffer: Buffer.from('Jo '.repeat(1600000)) },
      { name: 'small.txt', mimeType: 'text/plain', buffer: Buffer.from('hi\n') }]);
    await chips(2);
    await ask('run: ls /workspace/data');
    assert.deepEqual(runs.pop().files.map(f => f.name), ['small.txt']);
    assert.deepEqual(results(), ['Note: grows.txt is too large for the sandbox once its private values are replaced by placeholders, so it did not come along to /workspace/data.\n' + ok('small.txt\n')]);
    assert.deepEqual(await notes(), ['Too large for the sandbox once masked: grows.txt']);
  } finally {
    await maskOff(); await hide([]);
    // The chat holds megabytes of text: emptied, so that the next tests do not save it again and again.
    await ui.sl(() => { const sl = window.__sl, c = sl.current(); if (c) { c.messages.length = 0; sl.saveChats(); } });
  }
});

// A value the mask knows is not hidden where a lowercase letter follows it, as inside a longer word: with Jan hidden,
// January stays, so a command on the file in /workspace/data still finds the month. Anywhere else it is hidden, also
// glued to what stands before it (a letter, a digit, an escape such as \n in JSON or code) or before a capital.
test('under the mask, a known value is hidden also glued to other text, but not inside a longer word', { skip }, async () => {
  await page.click('#newChat');
  await hide(['Jan']);
  await maskOn();
  try {
    await page.setInputFiles('#file', [{ name: 'months.csv', mimeType: 'text/csv', buffer: Buffer.from('who,month\nJan,January\nPiet,June\n') }]);
    await chips(1);
    await ask('run: cat /workspace/data/months.csv; grep -c January /workspace/data/months.csv');
    assert.deepEqual(runs.pop().files.map(f => [f.name, text(f)]), [['months.csv', 'who,month\n⟦NAME-1⟧,January\nPiet,June\n']]);
    assert.deepEqual(results(), [ok('who,month\n⟦NAME-1⟧,January\nPiet,June\n1\n')]);
    // With an s or digits glued to its end, next to signs, and after a capital; not before a lowercase letter.
    const out = await ui.sl(async () => { const { maskText } = await import('/app/features/mask.js'); return maskText(window.__sl.current(), 'Jan, January, Jans, Jan2024, (Jan), Janet, DeJan and _Jan_.'); });
    assert.equal(out, '⟦NAME-1⟧, January, ⟦NAME-1⟧s, ⟦NAME-1⟧2024, (⟦NAME-1⟧), Janet, De⟦NAME-1⟧ and _⟦NAME-1⟧_.');
    // A chat that knows Sofie Janssens, Janssens and Jan: each is hidden after an escape (\n, \t), a letter or a digit,
    // and before a capital. Only a lowercase letter after it (Janssenslaan, January) keeps it as it is.
    const glued = await ui.sl(async () => {
      const { maskText } = await import('/app/features/mask.js');
      const c = { id: 'glued', messages: [], maskWords: ['Sofie Janssens', 'Janssens'] };
      maskText(c, 'Sofie Janssens, Janssens and Jan.');
      return { map: c.maskMap, out: ['{"note": "Call\\nSofie Janssens"}', 'printf "Hi\\tJanssens"', 'OfferteJanssens.pdf', 'sofieJanssens', '2024Sofie Janssens', 'JanssensBV',
        'Janssenslaan 5', 'January', 'Jans', 'DeJan', 'Sofie Janssens', 'Jan2024'].map(t => maskText(c, t)) };
    });
    assert.deepEqual(glued.map, { '⟦NAME-1⟧': 'Sofie Janssens', '⟦NAME-2⟧': 'Janssens', '⟦NAME-3⟧': 'Jan' });
    assert.deepEqual(glued.out, ['{"note": "Call\\n⟦NAME-1⟧"}', 'printf "Hi\\t⟦NAME-2⟧"', 'Offerte⟦NAME-2⟧.pdf', 'sofie⟦NAME-2⟧', '2024⟦NAME-1⟧', '⟦NAME-2⟧BV',
      'Janssenslaan 5', 'January', '⟦NAME-3⟧s', 'De⟦NAME-3⟧', '⟦NAME-1⟧', '⟦NAME-3⟧2024']);
    // A name in capitals (ING, KBC) is not hidden inside a longer word in capitals either: WARNING and logging.WARNING
    // stay, so code and logs in /workspace/data keep working. Glued to anything else it is hidden, as above.
    const caps = await ui.sl(async () => {
      const { maskText } = await import('/app/features/mask.js');
      const c = { id: 'caps', messages: [], maskWords: ['ING', 'KBC'] };
      maskText(c, 'ING and KBC.');
      return { map: c.maskMap, out: ['WARNING: STRING PENDING', 'print(logging.WARNING, "my bank is ING")', 'myING', 'INGBank', '2024ING', 'x\\nING', 'KBCs', 'BKBC']
        .map(t => maskText(c, t)) };
    });
    const ph = Object.fromEntries(Object.entries(caps.map).map(([k, v]) => [v, k]));
    assert.deepEqual(Object.keys(ph).sort(), ['ING', 'KBC']);
    assert.deepEqual(caps.out, ['WARNING: STRING PENDING', `print(logging.WARNING, "my bank is ${ph.ING}")`, `my${ph.ING}`, `${ph.ING}Bank`, `2024${ph.ING}`,
      `x\\n${ph.ING}`, `${ph.KBC}s`, 'BKBC']);
  } finally { await maskOff(); await hide([]); }
});

// Skip and say why… under the mask (IMPROVE1 note 6): the note the person writes is read for names by the local model, as
// what a command prints is, and goes to the service with the placeholders, never the name. A reading that fails holds
// the reply: the note never goes out unread. The step shows the note as it was written, with the real name.
test('under the mask, the note of Skip and say why… goes with its placeholders; a local model that fails holds the reply', { skip }, async () => {
  const sysText = r => { const b = r.body; return b.system ? [].concat(b.system).map(x => typeof x === 'string' ? x : x.text || '').join('\n') : ((b.messages || []).find(m => m.role === 'system') || {}).content || ''; };
  const forNames = r => /^List the personal names/.test(sysText(r));
  await page.click('#newChat');
  await ui.use('local', 'local-test-model'); await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.sl(() => { const S = window.__sl.S; S.sandbox.approve = 'always'; window.__sl.saveSettings(); });
  app.model.script(r => !forNames(r) ? null : r.said.includes('Tom Maes') ? { error: { status: 500, message: 'The model is still loading.' } }
    : { text: JSON.stringify(['Ilse Peeters'].filter(n => r.said.includes(n))) });
  const skipWith = async (command, note) => {
    const n = await page.locator('.msg-assistant').count();
    await ui.say('run: ' + command);
    await page.waitForFunction(k => document.querySelectorAll('.msg-assistant').length > k, n, { polling: 50 });
    const q = page.locator('.msg-assistant').last().locator('.cmd-ask');
    await q.waitFor();
    await q.getByRole('button', { name: 'Skip and say why…', exact: true }).click();
    await q.getByRole('textbox', { name: 'Why you skip this command, or what to do instead', exact: true }).fill(note);
    await q.getByRole('button', { name: 'Skip with this note', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Send message' && !document.querySelector('#thread .live-dot, #thread .waiting'), null, { timeout: 90000, polling: 50 });
  };
  const since = app.model.requests.length, toService = () => app.model.requests.slice(since).filter(r => r.provider === 'anthropic');
  await maskOn();
  const ran = runs.length;
  try {
    await skipWith('npm install', 'ask Ilse Peeters first');
    assert.equal(runs.length, ran, 'nothing ran');
    assert.ok(app.model.requests.slice(since).some(r => forNames(r) && r.said.includes('ask Ilse Peeters first')), 'the local model read the note');
    assert.deepEqual(results(), ['The user looked at this command and chose not to run it, and wrote why or what to do instead: "ask ⟦NAME-1⟧ first". Go on as the user says.']);
    assert.equal(toService().some(r => JSON.stringify(r.body).includes('Ilse')), false, 'the name never went to the service');
    const [st] = await shownSteps();
    assert.equal(await page.locator('.msg-assistant').last().locator('.cmd-exit').first().textContent(), 'You chose not to run this command and wrote: “ask Ilse Peeters first”');
    assert.equal(st.command, '$ npm install');
    const labels = await ui.sl(() => window.__sl.current().messages.slice(-1)[0].steps.filter(x => x.t === 'route').map(x => x.label));
    assert.ok(labels.includes('Looked for names in your note'), JSON.stringify(labels));
    // The local model fails on the note: nothing of it goes out, and the reply is held with the reason.
    const before = toService().length;
    await skipWith('make deploy', 'mail Tom Maes instead');
    assert.equal(toService().length, before + 1, 'only the round that asked for the command went; nothing went with the skip');
    assert.equal(toService().pop().results.length, 0);
    assert.equal(toService().some(r => JSON.stringify(r.body).includes('Tom Maes')), false);
    const box = page.locator('.msg-error-box').last();
    assert.match(await box.locator('.msg-error').innerText(), /^Your local model .+, so nothing was sent: the privacy mask sends nothing your local model has not read\./);
    assert.equal(runs.length, ran, 'nothing ran');
  } finally {
    app.model.script(null);
    await maskOff();
    await ui.sl(() => { const S = window.__sl.S; S.sandbox.approve = 'never'; window.__sl.saveSettings(); });
  }
});

test('the page logged no errors', { skip }, () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
