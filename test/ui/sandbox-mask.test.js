'use strict';
// The privacy mask and the sandbox computer (sandbox/tool.js, features/python.js runFiles): what the mask keeps from the
// service (pictures, PDFs without readable text, files that are not text) stays out of the sandbox too, as a command
// could print it back to the model; the model is told which files, and why. A PDF whose text was read on this device is
// there as that text. Commands run as the service wrote them, with the placeholders: what they print, in whatever form
// (base64, a hash), holds no private value the service did not get as a placeholder. The step shows the real values,
// and says that the command ran with placeholders; the model is told so too. These tests need a sandbox runner:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sandbox-mask.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

const skip = process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner (SLEUTEL_RUNNER_URL) to test against';
let app, ui, page;
const runs = [];      // what the page asked the sandbox on the server to run
before(async () => {
  if (skip) return;
  app = await stack(); ui = await open(app); page = ui.page;
  page.on('request', r => { if (/\/api\/sandbox\/run$/.test(r.url())) runs.push(r.postDataJSON()); });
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
const HINT = '- The privacy mask is on: commands run exactly as you write them, placeholders included. Work with the placeholders; if a task needs a real value, tell the user to turn the privacy mask off.';
const system = r => { const s = r.body.system; return Array.isArray(s) ? s.map(x => (x && x.text) || '').join('\n') : String(s || ''); };
const maskIs = on => page.waitForFunction(v => !!window.__sl.S.mask.on === v, on);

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
    assert.deepEqual(run.files.map(f => [f.name, Buffer.from(f.b64, 'base64').toString()]), [['contract.pdf.txt', '--- page 1 ---\nContract between Acme Holding NV and Jan.\nContact: jan@voorbeeld.be']]);
    assert.match(sent().slice(-2)[0].said, /grep -c ⟦EMAIL-1⟧ /);                    // as the model got the message
    // grep -c finds no placeholder in contract.pdf.txt, which still holds the real address: 0 here. The step that puts
    // the masked text of the files in the sandbox (MASK-AFTER step 5) brings the 1 back.
    assert.deepEqual(results(), ['Note: scan.pdf is kept out of /workspace/data because of the privacy mask, which cannot mask pictures, PDFs without readable text or files that are not text.\n'
      + 'Note: dot.png went to /workspace/data before the privacy mask was turned on, and is still there. Leave it alone while the mask is on: it cannot mask what is in it.\n'
      + 'Note: because of the privacy mask, contract.pdf is in /workspace/data only as the text read from it: contract.pdf.txt.\n'
      + ok('contract.pdf.txt\ndot.png\n0\nContract between ⟦ORG-1⟧ and Jan.\n')]);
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
  const b64 = s => Buffer.from(s).toString('base64'), away = JSON.stringify(sent().slice(-2).map(r => r.body));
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

test('the page logged no errors', { skip }, () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
