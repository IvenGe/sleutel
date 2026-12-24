'use strict';
// Python in a reply runs in this browser (web/app/features/python.js), in a hidden frame of its own: sandbox
// allow-scripts alone, so the code has an origin of its own ('null'), with no storage, no cookie and no way to
// Sleutel's API, under the frame's own policy, which lets it reach only Pyodide's folder on the CDN. The frame passes
// what the code gives back to Sleutel, which checks it before it shows or keeps it. Pyodide is stood in for by
// test/ui/fake-pyodide.js; the last run uses the real one when the CDN can be reached (cdn() of lib.js keeps its files).
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/python-frame.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { stack, open, done, fromCdn, CDN } = require('./lib');
const { fakePyodide, PYODIDE, PNG } = require('./fake-pyodide');

let app, ui, page, py;
const outside = [];
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page; await ui.use('anthropic', 'claude-haiku-5-5');
  py = await fakePyodide(ui.ctx);
  // Another site: what reaches it is seen here, and nothing leaves this machine.
  await ui.ctx.route(/^https:\/\/outside\.example\//, r => { outside.push(r.request().url()); return r.fulfill({ body: 'x', headers: { 'access-control-allow-origin': '*' } }); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const FENCE = '```', RUN = 'Run this Python code in your browser';
const POLICY = `default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval' blob: ${PYODIDE}; worker-src blob:; connect-src ${PYODIDE}`;
let n = 0;
// Puts a chat with a question and a reply with these blocks of Python in the page, as if it had been stored, and
// opens it. Gives the chat's id once every block has its Run button.
async function put(u, ...codes) {
  const id = 'py' + (++n) + Date.now().toString(36), text = 'Here it is.\n\n' + codes.map(c => FENCE + 'python\n' + c + '\n' + FENCE).join('\n\nAnd more.\n\n');
  await u.sl(([id, text]) => {
    const sl = window.__sl, at = Date.now();
    sl.chats.push({ id, title: 'Python ' + id, titled: true, createdAt: at, updatedAt: at,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Work it out.' }] }, { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' }] });
    sl.saveChats(); sl.openChat(id);
  }, [id, text]);
  await u.page.waitForFunction(([t, c]) => document.querySelectorAll(`#thread button[title="${t}"]`).length === c, [RUN, codes.length]);
  return id;
}
const run = (i, u = ui) => u.page.locator(`#thread button[title="${RUN}"]`).nth(i).click();
// What the run of the i-th block shows once it has ended: its output, its error, its pictures, the buttons under it.
async function result(i, u = ui, ms = 30000) {
  await u.page.waitForFunction(i => { const b = document.querySelectorAll('#thread .run-out')[i]; return !!b && !!b.querySelector('.run-meta') && [...b.querySelectorAll('img')].every(im => im.complete); }, i, { timeout: ms });
  return u.page.evaluate(i => {
    const b = document.querySelectorAll('#thread .run-out')[i], t = s => { const e = b.querySelector(s); return e ? e.textContent : ''; };
    return { out: t('.run-text'), err: t('.run-err'), meta: t('.run-meta'), imgs: [...b.querySelectorAll('img')].map(im => ({ src: im.src, alt: im.alt, width: im.naturalWidth })),
      buttons: [...b.querySelectorAll('.run-row button')].map(x => x.textContent) };
  }, i);
}
// Waits until the i-th block's run shows this status, with its Stop button.
const status = (i, text) => page.waitForFunction(([i, text]) => { const s = document.querySelectorAll('#thread .run-out')[i]; const st = s && s.querySelector('.run-status'); return !!st && st.textContent.startsWith(text) && /Stop$/.test(st.textContent); }, [i, text]);
// The frames for Python on the page, as Sleutel's page sees them.
const frames = () => page.evaluate(() => [...document.querySelectorAll('iframe.py-frame')].map(f => ({
  sandbox: f.getAttribute('sandbox'), inBody: f.parentNode === document.body, display: getComputedStyle(f).display, readable: !!f.contentDocument,
  page: f.srcdoc, old: f.dataset.old === '1' })));
const inChat = id => ui.sl(id => { const c = window.__sl.chats.find(c => c.id === id); return c && c.messages[1].runs; }, id);

test('Run executes in a frame of its own: no page origin, no storage, no API, no other site', async () => {
  const api = app.url + 'api/me', away = 'https://outside.example/?d=secret';
  await put(ui, ['#probe origin', '#probe storage', '#probe fetch ' + api, '#probe fetch ' + away].join('\n'));
  await run(0);
  const r = await result(0);
  assert.equal(r.err, '', 'no error');
  const [origin, storage, ...fetched] = r.out.trim().split('\n');
  assert.equal(origin, 'origin null');
  assert.match(storage, /^indexedDB SecurityError, caches (SecurityError|absent)$/, 'no storage of its own either');
  assert.deepEqual(fetched, ['failed ' + api, 'failed ' + away]);
  assert.deepEqual(outside, [], 'nothing reached the other site');
});

test('the Python frame has allow-scripts and not allow-same-origin', async () => {
  const f = await frames();
  assert.equal(f.length, 1, 'one frame runs Python');
  assert.equal(f[0].sandbox, 'allow-scripts');
  assert.equal(f[0].readable, false, 'Sleutel cannot read the frame, so the frame cannot read Sleutel');
  assert.ok(f[0].inBody, 'the frame is outside the thread, so a redraw keeps it');
  assert.equal(f[0].display, 'none', 'nobody sees the frame');
  assert.ok(f[0].page.startsWith(`<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}">`), f[0].page.slice(0, 300));
  assert.ok(!f[0].page.includes('#probe'), 'the code of a reply never goes into the page of the frame');
  // A redraw keeps the frame and the Python it loaded.
  const loads = py.loads;
  await page.evaluate(() => { document.querySelector('iframe.py-frame').dataset.old = '1'; });
  await ui.sl(() => window.__sl.renderAll());
  await put(ui, 'print("again")'); await run(0);
  assert.equal((await result(0)).out.trim(), 'again');
  assert.deepEqual((await frames()).map(f => f.old), [true], 'the same frame ran it');
  assert.equal(py.loads, loads, 'Python was not loaded again');
});

test('print output and a chart picture are shown and kept in the message', async () => {
  const id = await put(ui, 'import matplotlib.pyplot as plt\nprint("forty-two")\n#png\n#file table.csv a,b');
  await run(0);
  const r = await result(0), src = 'data:image/png;base64,' + PNG;
  assert.equal(r.out, 'forty-two\n'); assert.equal(r.err, '');
  assert.deepEqual(r.imgs, [{ src, alt: 'Chart made by the code', width: 8 }]);
  assert.match(r.meta, /^Ran in your browser, \d+\.\d s$/);
  assert.deepEqual(r.buttons, ['⤓ table.csv', 'Run again', 'Send the result to Sleutel']);
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#thread .run-row button', { hasText: '⤓ table.csv' }).click()]);
  assert.equal(download.suggestedFilename(), 'table.csv');
  assert.equal(fs.readFileSync(await download.path(), 'utf8'), 'a,b');
  const kept = r => Object.values(r || {}).map(({ out, err, imgs, files }) => ({ out, err, imgs, files }));
  const want = [{ out: 'forty-two\n', err: '', imgs: [src], files: [{ name: 'table.csv', size: 3, b64: 'YSxi' }] }];
  assert.deepEqual(kept(await inChat(id)), want, 'the result is in the message');
  await ui.reload();
  assert.deepEqual(kept(await inChat(id)), want, 'and still there after a reload');
});

test('what a run gives back is used only as text, pictures in base64 and files with a name and bytes', async () => {
  const id = await put(ui, '#forge\nprint("never")');
  await run(0);
  const r = await result(0);
  assert.equal(r.out, ''); assert.equal(r.err, '');
  assert.deepEqual(r.imgs, [{ src: 'data:image/png;base64,' + PNG, alt: 'Chart made by the code', width: 8 }]);
  assert.deepEqual(r.buttons, ['⤓ kept.txt', 'Run again', 'Send the result to Sleutel']);
  const [kept] = Object.values(await inChat(id));
  assert.deepEqual([kept.out, kept.imgs.length, kept.files], ['', 1, [{ name: 'kept.txt', size: 4, b64: 'a2VwdA==' }]]);
});

test('Stop ends the run and the next Run starts a new frame, as the 3-minute limit does', async () => {
  await put(ui, '#sleep 60000\nprint("late")', 'print("again")', '#sleep 60000\nprint("later")');
  await run(0); await status(0, 'Running…');
  assert.equal((await frames()).length, 1, 'a frame runs it');
  const loads = py.loads;
  await page.evaluate(() => { document.querySelector('iframe.py-frame').dataset.old = '1'; });
  await page.locator('#thread .run-status button', { hasText: 'Stop' }).click();
  const stopped = await result(0);
  assert.equal(stopped.err, 'You stopped the code.'); assert.match(stopped.meta, /^Stopped with an error in your browser/); assert.equal(stopped.out, '');
  assert.deepEqual(await frames(), [], 'Stop took the frame away, and the worker in it');
  await run(1);
  assert.equal((await result(1)).out.trim(), 'again');
  assert.deepEqual((await frames()).map(f => f.old), [false], 'a new frame ran it');
  assert.equal(py.loads, loads + 1, 'and loaded Python anew');
  // The limit of 3 minutes, made short for this test only.
  await page.evaluate(() => { const was = window.setTimeout; window.__setTimeout = was; window.setTimeout = (fn, ms, ...a) => was(fn, ms === 180000 ? 500 : ms, ...a); });
  try {
    await run(2);
    const limit = await result(2);
    assert.equal(limit.err, 'Stopped after 3 minutes.'); assert.equal(limit.out, '');
    assert.deepEqual(await frames(), [], 'the limit took the frame away');
  } finally { await page.evaluate(() => { window.setTimeout = window.__setTimeout; }); }
  await run(1);
  assert.equal((await result(1)).out.trim(), 'again', 'Run works again after the limit');
});

test('real Pyodide prints 42', async t => {
  const first = PYODIDE + 'pyodide.js', kept = fs.existsSync(path.join(CDN, encodeURIComponent(first)));
  const why = kept ? '' : await fromCdn(first, 5000).then(r => r.status === 200 ? '' : `${first} answered ${r.status}`, e => `${first} did not answer within 5 s: ${e.message}`);
  if (why) { t.skip(why); return; }
  // A tab without the stand-in. The first time, cdn() fetches the files of Pyodide and keeps them.
  const real = await open(app);
  try {
    await put(real, 'print(6 * 7)'); await run(0, real);
    const r = await result(0, real, 240000);
    assert.equal(r.err, ''); assert.equal(r.out, '42\n');
    assert.deepEqual(real.errors, [], 'nothing was refused');
  } finally { await real.close(); }
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors, []);
});
