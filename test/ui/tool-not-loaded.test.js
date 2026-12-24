'use strict';
// A file whose text Sleutel reads with a tool from elsewhere (the zip tool for Word, PowerPoint and the like, the PDF
// reader for a PDF), while that tool did not load: refused by its hash, or not reached. Sleutel says so, and does not
// attach the file as one it cannot read, nor say that there is no text in it (ui/attachments.js, features/kb.js).
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/tool-not-loaded.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// What the toast says after fn, once it says something that matches re (or after a while, whatever it says then).
const toastAfter = async (fn, re) => {
  await page.evaluate(() => { const t = document.getElementById('toast'); t.textContent = ''; t.classList.remove('is-on'); });
  await fn();
  await page.waitForFunction(re => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(re).test(t.textContent); }, re.source, { timeout: 20000 }).catch(() => {});
  return page.evaluate(() => document.getElementById('toast').textContent);
};

test('a Word file attached while the zip tool did not load is not attached, and the toast says why', async () => {
  await page.evaluate(() => { delete window.JSZip; });       // as when its hash did not match or it was not reached
  const said = await toastAfter(() => page.setInputFiles('#file', { name: 'hello.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('PK\u0003\u0004 not read') }), /hello\.docx/);
  assert.equal(said, 'The zip tool did not load, so the text of hello.docx could not be read. Check the connection and try again.');
  const pending = await page.evaluate(async () => { const { app } = await import('/app/core/app.js'); return app.pendingFiles.map(f => f.name); });
  assert.deepEqual(pending, [], 'nothing is attached in its place');
});

test('a PDF added to a project while the PDF reader did not load is not added, and the toast says why', async () => {
  await page.route('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/**', r => r.fulfill({ status: 404, body: '' }));
  const kb = await page.evaluate(() => { const pr = { id: 'p-kb', name: 'Garden', instructions: '' }; window.__sl.projects.push(pr); return pr.id; });
  const said = await toastAfter(() => page.evaluate(async id => {
    const sl = window.__sl, pr = sl.projects.find(p => p.id === id), f = new File([new Uint8Array([37, 80, 68, 70, 45])], 'hello.pdf', { type: 'application/pdf' });
    await sl.kbAdd(pr, [f]);
  }, kb), /hello\.pdf/);
  assert.equal(said, 'The tool that reads hello.pdf did not load, so it could not be added. Check the connection and try again.');
  assert.deepEqual(await page.evaluate(id => (window.__sl.projects.find(p => p.id === id).kb || []).length, kb), 0);
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource|pdf\.min\.js/.test(e)), []);
});
