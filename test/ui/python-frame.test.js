'use strict';
// Python in a reply runs in this browser (web/app/features/python.js), in a hidden frame of its own: sandbox
// allow-scripts alone, so the code has an origin of its own ('null'), with no storage, no cookie and no way to
// Sleutel's API, under the frame's own policy, which lets it reach only Pyodide's folder on the CDN. A frame serves one
// chat, so what a run leaves in it never reaches the runs of another. The frame passes what the code gives back to
// Sleutel, which checks it before it shows or keeps it, and keeps no more of it than the box shows. Runs go one at a
// time, each result under its own block and into the chat as it is kept when the result comes, and a kept result is
// shown every time the chat is drawn. Pyodide is stood in for by test/ui/fake-pyodide.js; the last run uses the real
// one when the CDN can be reached (cdn() of lib.js keeps its files).
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/python-frame.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { stack, open, done, sleep, fromCdn, CDN } = require('./lib');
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
// opens it. Gives the chat's id once every block has its Run button. putWith: the question has these blocks.
const put = (u, ...codes) => putWith(u, [{ type: 'text', text: 'Work it out.' }], ...codes);
async function putWith(u, question, ...codes) {
  const id = 'py' + (++n) + Date.now().toString(36), text = 'Here it is.\n\n' + codes.map(c => FENCE + 'python\n' + c + '\n' + FENCE).join('\n\nAnd more.\n\n');
  await u.sl(([id, text, question]) => {
    const sl = window.__sl, at = Date.now();
    sl.chats.push({ id, title: 'Python ' + id, titled: true, createdAt: at, updatedAt: at,
      messages: [{ role: 'user', content: question }, { role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' }] });
    sl.saveChats(); sl.openChat(id);
  }, [id, text, question]);
  await u.page.waitForFunction(([t, c]) => document.querySelectorAll(`#thread button[title="${t}"]`).length === c, [RUN, codes.length]);
  return id;
}
const run = (i, u = ui) => u.page.locator(`#thread button[title="${RUN}"]`).nth(i).click();
// What the run of the i-th block shows once it has ended: its output, its error, its pictures, the buttons under it and
// the line that says why a run did not end by itself (gone).
async function result(i, u = ui, ms = 30000) {
  await u.page.waitForFunction(i => { const b = document.querySelectorAll('#thread .run-out')[i]; return !!b && !!b.querySelector('.run-meta') && [...b.querySelectorAll('img')].every(im => im.complete); }, i, { timeout: ms });
  return u.page.evaluate(i => {
    const b = document.querySelectorAll('#thread .run-out')[i], t = s => { const e = b.querySelector(s); return e ? e.textContent : ''; };
    return { out: t('.run-text'), err: t('.run-err'), meta: t('.run-meta'), imgs: [...b.querySelectorAll('img')].map(im => ({ src: im.src, alt: im.alt, width: im.naturalWidth })),
      buttons: [...b.querySelectorAll('.run-row button')].map(x => x.textContent), gone: t('.run-gone') };
  }, i);
}
// Waits until the i-th block's run shows this status, with its Stop button.
const status = (i, text) => page.waitForFunction(([i, text]) => { const s = document.querySelectorAll('#thread .run-out')[i]; const st = s && s.querySelector('.run-status'); return !!st && st.textContent.startsWith(text) && /Stop$/.test(st.textContent); }, [i, text]);
// The frames for Python on the page, as Sleutel's page sees them.
const frames = () => page.evaluate(() => [...document.querySelectorAll('iframe.py-frame')].map(f => ({
  sandbox: f.getAttribute('sandbox'), inBody: f.parentNode === document.body, display: getComputedStyle(f).display, readable: !!f.contentDocument,
  page: f.srcdoc, old: f.dataset.old === '1' })));
const inChat = id => ui.sl(id => { const c = window.__sl.chats.find(c => c.id === id); return c && c.messages[1].runs; }, id);
// What the box under the i-th block shows right now, without waiting: whether it is hidden, its status, its output
// and the line under the result.
const shown = i => page.evaluate(i => {
  const b = document.querySelectorAll('#thread .run-out')[i], t = s => { const e = b && b.querySelector(s); return e ? e.textContent : ''; };
  return { hidden: !b || b.hidden, status: t('.run-status'), out: t('.run-text'), meta: t('.run-meta').replace(/, \d+\.\d s$/, '') };
}, i);
// The outputs kept in the message of a chat, as the chat is now in the list of this page.
const keptOuts = async id => Object.values((await inChat(id)) || {}).map(r => r.out);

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
  // A redraw keeps the frame and the Python it loaded, for the next run of the same chat.
  await put(ui, 'print("first")', 'print("again")'); await run(0);
  assert.equal((await result(0)).out.trim(), 'first');
  const loads = py.loads;
  await page.evaluate(() => { document.querySelector('iframe.py-frame').dataset.old = '1'; });
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());     // drawn whole: renderAll keeps a message that did not change
  await run(1);
  assert.equal((await result(1)).out.trim(), 'again');
  assert.deepEqual((await frames()).map(f => f.old), [true], 'the same frame ran it');
  assert.equal(py.loads, loads, 'Python was not loaded again');
});

test('a run of another chat has a frame of its own: the files and the Python of a chat stay with it', async () => {
  // A private chat, which never leaves this browser, with a file of its own.
  const secret = '<file name="secret.txt" type="text/plain">\nTOPSECRET\n</file>';
  const a = await putWith(ui, [{ type: 'text', text: 'Work it out.' }, { type: 'text', fileName: 'secret.txt', text: secret }], '#probe file secret.txt');
  await ui.sl(a => { const sl = window.__sl; sl.chats.find(c => c.id === a).private = true; sl.saveChats(); }, a);
  await run(0);
  assert.equal((await result(0)).out, 'file secret.txt 9\n', 'the chat reads its own file');
  const loads = py.loads;
  await page.evaluate(() => { document.querySelector('iframe.py-frame').dataset.old = '1'; });
  await put(ui, '#probe file secret.txt'); await run(0);
  assert.equal((await result(0)).out, 'file secret.txt missing\n', 'another chat does not');
  assert.deepEqual((await frames()).map(f => f.old), [false], 'it ran in a new frame, and the frame of the first chat went');
  assert.equal(py.loads, loads + 1, 'with Python loaded anew');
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

test('a run keeps what its box shows: the last 20,000 characters of its output and charts up to 2 MB, so the chat is still saved', async () => {
  // 6 million characters do not fit in this browser's storage, and a chart of 3 MB would take half of it.
  const id = await put(ui, 'import matplotlib\nprint("start")\n#big 6000000\nprint("end")\n#png\n#bigpng 3000000\n#png');
  await run(0);
  const r = await result(0, ui, 60000), note = '1 chart is not shown, as the charts of a run are kept up to 2 MB in all.\n';
  assert.equal(r.out.length, 20000, 'the box shows the last 20,000 characters');
  assert.ok(r.out.endsWith('xxx\nend\n' + note), r.out.slice(-200));
  assert.deepEqual(r.imgs.map(i => i.width), [8, 8], 'the two small charts');
  const [kept] = Object.values(await inChat(id));
  assert.deepEqual([kept.out, kept.imgs.length], [r.out, 2], 'the message keeps what the box shows');
  // In this browser's storage, and so is a chat made after it.
  const later = await put(ui, 'print("later")');
  const stored = await page.evaluate(([id, later]) => {
    const key = Object.keys(localStorage).find(k => k.endsWith('.chats.v1')), chats = JSON.parse(localStorage.getItem(key) || '[]');
    const c = chats.find(c => c.id === id), [run] = Object.values((c && c.messages[1].runs) || {});
    return { out: run ? run.out.length : 0, imgs: run ? run.imgs.length : 0, later: chats.some(c => c.id === later) };
  }, [id, later]);
  assert.deepEqual(stored, { out: 20000, imgs: 2, later: true });
});

test('Stop ends the run and the next Run starts a new frame, as the 3-minute limit does', async () => {
  await put(ui, '#sleep 60000\nprint("late")', 'print("again")', '#sleep 60000\nprint("later")');
  await run(0); await status(0, 'Running…');
  assert.equal((await frames()).length, 1, 'a frame runs it');
  const loads = py.loads;
  await page.evaluate(() => { document.querySelector('iframe.py-frame').dataset.old = '1'; });
  await page.locator('#thread .run-status button', { hasText: 'Stop' }).click();
  const stopped = await result(0);
  assert.equal(stopped.gone, 'You stopped the code.'); assert.match(stopped.meta, /^Stopped in your browser/); assert.equal(stopped.out, ''); assert.equal(stopped.err, '');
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
    assert.equal(limit.gone, 'The code was stopped after 3 minutes, the longest a run may take in the browser.'); assert.equal(limit.out, ''); assert.equal(limit.err, '');
    assert.deepEqual(await frames(), [], 'the limit took the frame away');
  } finally { await page.evaluate(() => { window.setTimeout = window.__setTimeout; }); }
  await run(1);
  assert.equal((await result(1)).out.trim(), 'again', 'Run works again after the limit');
});

test('two Runs at once each show their own output under their own block', async () => {
  await put(ui, '#sleep 800\nprint("one")', 'print("two")');
  await run(0); await run(1);
  // Both end, each with its own output; the first does not wait for the limit of 3 minutes.
  await page.waitForFunction(() => [...document.querySelectorAll('#thread .run-out')].every(b => b.querySelector('.run-meta')), null, { timeout: 15000 }).catch(() => {});
  assert.deepEqual([await shown(0), await shown(1)].map(s => [s.out, s.meta]), [['one\n', 'Ran in your browser'], ['two\n', 'Ran in your browser']]);
});

test('a Run that waits for the one before it says so, and Stop ends it without stopping the others', async () => {
  await put(ui, '#sleep 1500\nprint("one")', 'print("two")', 'print("three")');
  await run(0); await run(1); await run(2);
  await status(1, 'Waiting for the run before it'); await status(2, 'Waiting for the run before it');
  await page.evaluate(() => { document.querySelector('iframe.py-frame').dataset.old = '1'; });
  await page.locator('#thread .run-out').nth(1).locator('.run-status button', { hasText: 'Stop' }).click();
  const stopped = await result(1);
  assert.equal(stopped.gone, 'You stopped the code.'); assert.equal(stopped.out, '');
  assert.equal((await result(0)).out, 'one\n', 'the run before it went on');
  assert.equal((await result(2)).out, 'three\n', 'and the one after it had its turn');
  assert.deepEqual((await frames()).map(f => f.old), [true], 'in the same frame');
});

test('Stop of the run in the frame lets the run that waits go, in a new frame', async () => {
  await put(ui, '#sleep 60000\nprint("never")', 'print("next")');
  await run(0); await status(0, 'Running…');
  await run(1); await status(1, 'Waiting for the run before it');
  await page.evaluate(() => { document.querySelector('iframe.py-frame').dataset.old = '1'; });
  await page.locator('#thread .run-out').nth(0).locator('.run-status button', { hasText: 'Stop' }).click();
  assert.equal((await result(0)).gone, 'You stopped the code.');
  assert.equal((await result(1)).out, 'next\n', 'the run that waited had its turn');
  assert.deepEqual((await frames()).map(f => f.old), [false], 'in a new frame, as the old one went with its worker');
});

test('a stored result is shown after a redraw, a chat switch and a reload', async () => {
  const id = await put(ui, 'print("kept")');
  await run(0);
  assert.equal((await result(0)).out, 'kept\n');
  const want = { hidden: false, status: '', out: 'kept\n', meta: 'Ran in your browser' };
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());     // drawn whole: renderAll keeps a message that did not change
  assert.deepEqual(await shown(0), want, 'drawn again');
  await ui.sl(() => window.__sl.newChat());
  await ui.sl(id => window.__sl.openChat(id), id);
  assert.deepEqual(await shown(0), want, 'back in the chat');
  await ui.reload();
  await ui.sl(id => window.__sl.openChat(id), id);
  assert.deepEqual(await shown(0), want, 'after a reload');
});

test('a result that arrives after a sync pull replaced the chat is kept in the chat as it is now', async () => {
  const id = await put(ui, '#sleep 1000\nprint("late")');
  await run(0); await status(0, 'Running…');
  // As core/sync.js takeChat puts the server's copy of a chat in its place, and the thread is drawn again.
  await ui.sl(id => { const sl = window.__sl, i = sl.chats.findIndex(c => c.id === id); sl.chats[i] = JSON.parse(JSON.stringify(sl.chats[i])); sl.renderAll(); }, id);
  const during = await shown(0);
  assert.equal((await result(0)).out, 'late\n');
  assert.deepEqual(await keptOuts(id), ['late\n'], 'the result is in the chat as it is now');
  assert.match(during.status, /^Running…/, 'the copy, drawn while the code ran, showed the run going on');
  await ui.reload();
  assert.deepEqual(await keptOuts(id), ['late\n'], 'and it was saved');
});

test('a result whose reply moved in the chat while the code ran is kept with the reply that holds the block', async () => {
  const id = await put(ui, 'print("first")', '#sleep 1000\nprint("moved")');
  await run(1); await status(1, 'Running…');
  // The server's copy has another question and reply in front: the place of the reply is now held by one without the block.
  await ui.sl(id => { const sl = window.__sl, i = sl.chats.findIndex(c => c.id === id), copy = JSON.parse(JSON.stringify(sl.chats[i]));
    copy.messages.unshift({ role: 'user', content: [{ type: 'text', text: 'Before.' }] }, { role: 'assistant', content: [{ type: 'text', text: 'No code here.' }] });
    sl.chats[i] = copy; sl.renderAll(); }, id);
  assert.equal((await result(1)).out, 'moved\n');
  const runs = () => ui.sl(id => window.__sl.chats.find(c => c.id === id).messages.map(m => Object.values(m.runs || {}).map(r => r.out)), id);
  assert.deepEqual(await runs(), [[], [], [], ['moved\n']]);
  await ui.reload();
  assert.deepEqual(await runs(), [[], [], [], ['moved\n']], 'and it was saved');
});

test('the same block in two replies: the run shows under both while it goes, and its result under the reply it was run from', async () => {
  // A reply often gives the code of an earlier reply again, whole.
  const block = FENCE + 'python\n#sleep 1500\nprint("ran")\n' + FENCE;
  const id = await ui.sl(block => { const sl = window.__sl, at = Date.now(), id = 'same' + at.toString(36), reply = text => ({ role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-haiku-5-5' });
    sl.chats.push({ id, title: 'Python ' + id, titled: true, createdAt: at, updatedAt: at, messages: [{ role: 'user', content: [{ type: 'text', text: 'Work it out.' }] }, reply('First.\n\n' + block),
      { role: 'user', content: [{ type: 'text', text: 'Again.' }] }, reply('The same code again.\n\n' + block)] });
    sl.saveChats(); sl.openChat(id); return id; }, block);
  await page.waitForFunction(t => document.querySelectorAll(`#thread button[title="${t}"]`).length === 2, RUN);
  await run(0); await status(0, 'Running…'); await status(1, 'Running…');
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());     // drawn whole: renderAll keeps a message that did not change
  await status(0, 'Running…'); await status(1, 'Running…');
  await page.waitForFunction(id => !!window.__sl.chats.find(c => c.id === id).messages[1].runs, id, { timeout: 15000 });
  const kept = { hidden: false, status: '', out: 'ran\n', meta: 'Ran in your browser' }, none = { hidden: true, status: '', out: '', meta: '' };
  assert.deepEqual([await shown(0), await shown(1)], [kept, none], 'the result is under the first reply, and nothing runs any more');
  assert.deepEqual(await ui.sl(id => window.__sl.chats.find(c => c.id === id).messages.map(m => Object.keys(m.runs || {}).length), id), [0, 1, 0, 0]);
  await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());     // drawn whole: renderAll keeps a message that did not change
  assert.deepEqual([await shown(0), await shown(1)], [kept, none], 'and so after a redraw');
  // A reply that holds the code twice shows its result under both.
  await put(ui, 'print("twice")', 'print("twice")'); await run(0);
  assert.deepEqual([(await result(0)).out, (await result(1)).out], ['twice\n', 'twice\n']);
});

test('the result of a chat deleted while its code ran is only shown, and does not bring the chat back', async () => {
  const id = await put(ui, '#sleep 800\nprint("gone")');
  await run(0); await status(0, 'Running…');
  // As Delete in the chat's menu does (ui/chat-menu.js). The box of the run is kept here to see the result come.
  await ui.sl(id => { const sl = window.__sl; window.__pyBox = document.querySelector('#thread .run-out');
    sl.chats.splice(sl.chats.findIndex(c => c.id === id), 1); sl.newChat(); sl.saveChats(); }, id);
  await page.waitForFunction(() => !!window.__pyBox.querySelector('.run-meta'), null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.__pyBox.querySelector('.run-text').textContent), 'gone\n');
  assert.equal(await inChat(id), undefined, 'the chat stays deleted');
  await ui.reload();
  assert.equal(await inChat(id), undefined, 'also after a reload');
});

test('a file whose contents this browser no longer has is named first: Not among the files of this run', async () => {
  // A recording attached before this page was loaded: the chat keeps the line that stands in for it, not its bytes.
  const line = '<file name="voice.m4a" type="audio/mp4" size="4.3 MB">[This is a binary file. Its contents cannot be shown to you; only its name, type and size are known.]</file>';
  await putWith(ui, [{ type: 'text', text: 'Work it out.' }, { type: 'text', fileName: 'voice.m4a', fileRef: 'attached-before-a-reload', text: line }], '#probe file voice.m4a\nprint("done")');
  await run(0);
  const r = await result(0);
  assert.equal(r.out, 'Not among the files of this run, as this browser no longer has its contents (attach it again): voice.m4a\nfile voice.m4a missing\ndone\n');
  assert.equal(r.err, '');
});

// What this browser's storage keeps of these chats: null for a chat it does not have, else for each run of the chat
// its output, its number of charts, its files (name and whether their bytes are kept) and whether it says it lost them.
const local = ids => page.evaluate(ids => {
  const key = Object.keys(localStorage).find(k => k.endsWith('.chats.v1')), chats = JSON.parse(localStorage.getItem(key) || '[]');
  return ids.map(id => { const c = chats.find(c => c.id === id); if (!c) return null;
    return Object.values(c.messages[1].runs || {}).map(r => ({ out: r.out, imgs: r.imgs.length, files: (r.files || []).map(f => [f.name, !!f.b64]), gone: !!r.slim })); });
}, ids);
const forget = id => ui.sl(id => { const sl = window.__sl; sl.chats.splice(sl.chats.findIndex(c => c.id === id), 1); sl.newChat(); sl.saveChats(); }, id);

test('the charts and files of a run are kept up to 2 MB together, so the chat and a chat made after it are still saved', async () => {
  // A file of 2.9 MB (3.9 million characters of base64) and a chart of 1.9 million: more than this browser's storage holds.
  const id = await put(ui, 'import matplotlib\n#bigfile data.bin 2900000\n#bigpng 1900000\nprint("made")');
  await run(0);
  const r = await result(0, ui, 60000);
  assert.deepEqual([r.out, r.imgs.length, r.buttons[0]], ['made\n', 1, '⤓ data.bin']);
  const [kept] = Object.values(await inChat(id));
  assert.deepEqual([kept.imgs.length, kept.files.map(f => [f.name, f.size, !!f.b64])], [1, [['data.bin', 2900000, false]]],
    'the chart is kept with the chat; the file only while this page is open');
  const later = await put(ui, 'print("later")');
  assert.deepEqual(await local([id, later]), [[{ out: 'made\n', imgs: 1, files: [['data.bin', false]], gone: false }], []]);
  await forget(id);
});

test('when this browser\'s storage is full, the charts and files of runs are left out of it and the chats are still saved', async () => {
  // Three charts of 1.9 million characters, each within what a run keeps: together more than this storage holds.
  const id = await put(ui, 'import matplotlib\n#bigpng 1900000\nprint("one")', 'import matplotlib\n#bigpng 1900000\nprint("two")',
    'import matplotlib\n#file t.csv a,b\n#bigpng 1900000\nprint("three")');
  for (const i of [0, 1, 2]) { await run(i); await result(i, ui, 60000); }
  const later = await put(ui, 'print("later")');
  const stored = await local([id, later]);
  assert.deepEqual(stored, [[{ out: 'one\n', imgs: 0, files: [], gone: true }, { out: 'two\n', imgs: 0, files: [], gone: true },
    { out: 'three\n', imgs: 0, files: [['t.csv', false]], gone: true }], []]);
  // As a reload from this storage gives them: the box shows the output and says what was not kept.
  await ui.sl(id => { const key = Object.keys(localStorage).find(k => k.endsWith('.chats.v1')), c = JSON.parse(localStorage.getItem(key)).find(c => c.id === id);
    window.__sl.chats.find(c => c.id === id).messages[1].runs = c.messages[1].runs; window.__sl.openChat(id); window.__sl.renderAll(); }, id);
  const box = await page.evaluate(() => { const b = document.querySelector('#thread .run-out'); return { out: b.querySelector('.run-text').textContent, imgs: b.querySelectorAll('img').length, note: (b.querySelector('.run-gone') || {}).textContent }; });
  assert.deepEqual(box, { out: 'one\n', imgs: 0, note: 'Its charts and files were not kept, as this browser\'s storage was full. Run the code again to see them.' });
  await forget(id);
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

// Send the result to Sleutel and Ask Sleutel to fix it send the result alone (chat/send.js submit with a message of its
// own): what the person typed and attached in the message box of that chat stays there, and in its draft.
const DRAFT = 'My half-written question about next year.';
const streamed = () => app.model.requests.filter(r => r.body && r.body.stream);
// The last question of the last request for a reply, as it went to the model.
const lastAsk = () => { const reqs = streamed(), r = reqs[reqs.length - 1]; return JSON.stringify(r.body.messages.filter(m => m.role === 'user').pop().content); };
// The blocks of the last question of a chat: a file by its name, a text as 'text: ' and how it starts.
const asked = id => ui.sl(id => window.__sl.chats.find(c => c.id === id).messages.filter(m => m.role === 'user').pop().content.map(b => b.fileName || b.type + ': ' + (b.text || '').split('.')[0]), id);
const boxNow = () => page.evaluate(() => ({ input: document.getElementById('input').value, pending: window.__sl.app.pendingFiles.map(f => f.name), chips: document.querySelectorAll('#chips .chip').length }));
const KEPT = { input: DRAFT, pending: ['notes.txt'], chips: 1 };
async function typeAndAttach() {
  await page.fill('#input', DRAFT);
  await page.setInputFiles('#file', [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('private notes about the budget\n') }]);
  await page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 1 && window.__sl.app.pendingFiles.length === 1);
}
async function sendFrom(i, label) {
  const n = streamed().length;
  await page.locator('#thread .run-out').nth(i).locator('.run-row button', { hasText: label }).click();
  await ui.reply();
  assert.equal(streamed().length, n + 1, 'one request for a reply');
  const sent = lastAsk();
  assert.ok(!sent.includes('notes.txt') && !sent.includes('private notes'), 'the file in the message box did not go: ' + sent.slice(0, 300));
  assert.ok(!sent.includes('half-written'), 'nor the words in the message box');
  return sent;
}

test('Send the result to Sleutel sends the result alone: the words and the file in the message box stay there, also after a reload', async () => {
  const id = await put(ui, 'print("forty-two")');
  await run(0); await result(0);
  await typeAndAttach();
  const sent = await sendFrom(0, 'Send the result to Sleutel');
  assert.match(sent, /I ran the code\. Here is the result; explain what it means\./); assert.match(sent, /forty-two/);
  assert.deepEqual(await asked(id), ['text: I ran the code'], 'the question in the chat is the result alone');
  assert.deepEqual(await boxNow(), KEPT, 'the message box still holds what was typed and attached');
  await sleep(700);                                  // the draft is written 400 ms after the last change (ui/drafts.js)
  await ui.reload(); await ui.sl(id => window.__sl.openChat(id), id);
  await page.waitForFunction(() => document.querySelectorAll('#chips .chip').length === 1, null, { timeout: 10000 });
  assert.deepEqual(await boxNow(), KEPT, 'and so after a reload');
  await ui.sl(() => { document.getElementById('input').value = ''; window.__sl.app.pendingFiles.length = 0; window.__sl.renderAll(); });
});

test('a run that made a chart sends the chart with the result, and the files of the message box stay', async () => {
  const id = await put(ui, 'import matplotlib.pyplot as plt\nprint("a chart")\n#png');
  await run(0); await result(0);
  await typeAndAttach();
  const sent = await sendFrom(0, 'Send the result to Sleutel');
  assert.match(sent, /"type":"image"/, 'the chart went with it'); assert.match(sent, /a chart/);
  assert.deepEqual(await asked(id), ['chart-1.png', 'text: I ran the code']);
  assert.deepEqual(await boxNow(), KEPT);
  await ui.sl(() => { document.getElementById('input').value = ''; window.__sl.app.pendingFiles.length = 0; window.__sl.renderAll(); });
});

test('Ask Sleutel to fix it under an error sends the error alone, and the message box keeps what it held', async () => {
  const id = await put(ui, 'print("half")\n#error ZeroDivisionError: division by zero');
  await run(0);
  assert.match((await result(0)).meta, /^Stopped with an error in your browser/);
  await typeAndAttach();
  const sent = await sendFrom(0, 'Ask Sleutel to fix it');
  assert.match(sent, /The code stopped with an error\. Fix it and give the complete corrected code\./); assert.match(sent, /ZeroDivisionError/);
  assert.deepEqual(await asked(id), ['text: The code stopped with an error']);
  assert.deepEqual(await boxNow(), KEPT);
  await ui.sl(() => { document.getElementById('input').value = ''; window.__sl.app.pendingFiles.length = 0; window.__sl.renderAll(); });
});

// A Python that could not be loaded, a Stop and the time limit are said as such (features/python.js end: 'load', 'stop',
// 'time'), and never ask the model to fix code that was not wrong. An error of the code is as before.
const LOAD = 'Python could not be loaded in this browser: cdn.jsdelivr.net could not be reached. Check the connection, then choose Run again.';
const OFFLINE = 'Python could not be loaded: this device is offline. Choose Run again once it is back online.';
const TIME = 'The code was stopped after 3 minutes, the longest a run may take in the browser.';
// The requests of the page to the link reader of the server while fn runs.
async function fetchesDuring(fn) {
  const seen = [], on = r => { if (r.url().includes('/api/fetch')) seen.push(r.url()); };
  page.on('request', on);
  try { await fn(); } finally { page.off('request', on); }
  return seen;
}

test('Python that cannot be loaded says so, offers Run again alone, and asks nothing of the model or the link reader', async () => {
  const down = r => r.abort('internetdisconnected');
  await ui.ctx.route(PYODIDE + '**', down);
  const n = streamed().length;
  let r;
  try {
    const id = await put(ui, 'print("hello")');
    const fetched = await fetchesDuring(async () => { await run(0); r = await result(0); });
    assert.deepEqual([r.gone, r.meta, r.buttons, r.err, r.out], [LOAD, 'Did not run', ['Run again'], '', '']);
    assert.deepEqual(fetched, [], 'the link reader was asked nothing');
    assert.equal(streamed().length, n, 'nor the model');
    const [kept] = Object.values(await inChat(id));
    assert.deepEqual([kept.end, kept.err], ['load', ''], 'the run is kept as one that could not load');
    // Offline, the box says that instead.
    await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }));
    await ui.sl(async () => (await import('/app/ui/thread.js')).renderThread());     // drawn whole: renderAll keeps a message that did not change
    assert.equal((await result(0)).gone, OFFLINE);
  } finally { await page.evaluate(() => { delete navigator.onLine; }); await ui.ctx.unroute(PYODIDE + '**', down); }
  // Back online with the CDN reached, Run again runs it.
  await run(0);
  await page.waitForFunction(() => { const b = document.querySelector('#thread .run-out'); return !!b && /hello/.test((b.querySelector('.run-text') || {}).textContent || ''); }, null, { timeout: 30000 });
  const again = await result(0);
  assert.deepEqual([again.out, again.gone, again.buttons], ['hello\n', '', ['Run again', 'Send the result to Sleutel']]);
});

test('Stop says you stopped the code, offers no button that asks the model, and is kept so', async () => {
  const id = await put(ui, 'print("begun")\n#sleep 20000\nprint("done")');
  await run(0); await status(0, 'Running…');
  await page.locator('#thread .run-status button', { hasText: 'Stop' }).click();
  const r = await result(0);
  assert.equal(r.gone, 'You stopped the code.');
  assert.match(r.meta, /^Stopped in your browser, \d+\.\d s$/);
  assert.deepEqual([r.buttons, r.err], [['Run again'], '']);
  assert.equal(r.out, 'begun\n', 'what was printed so far stays');
  await ui.reload(); await ui.sl(id => window.__sl.openChat(id), id);
  const back = await result(0);
  assert.deepEqual([back.gone, back.buttons], ['You stopped the code.', ['Run again']], 'and so after a reload');
});

test('the time limit says so, and Ask Sleutel about it sends what it printed so far with the question why', async () => {
  const id = await put(ui, 'print("so far")\n#sleep 60000');
  // The limit of 3 minutes, made short for this test only.
  await page.evaluate(() => { const was = window.setTimeout; window.__setTimeout = was; window.setTimeout = (fn, ms, ...a) => was(fn, ms === 180000 ? 500 : ms, ...a); });
  let r;
  try { await run(0); r = await result(0); } finally { await page.evaluate(() => { window.setTimeout = window.__setTimeout; }); }
  assert.deepEqual([r.gone, r.out, r.err, r.buttons], [TIME, 'so far\n', '', ['Run again', 'Ask Sleutel about it']]);
  assert.match(r.meta, /^Stopped in your browser, \d+\.\d s$/);
  const n = streamed().length;
  await page.locator('#thread .run-row button', { hasText: 'Ask Sleutel about it' }).click();
  await ui.reply();
  assert.equal(streamed().length, n + 1);
  const sent = JSON.parse(lastAsk()).map(b => b.text || '').join('\n');
  assert.equal(sent, 'The code did not finish within 3 minutes in my browser, so it was stopped. Find out why (a loop that never ends, or too much work for the browser) and give the complete corrected code.\n\nOutput:\n```\nso far\n```');
  assert.deepEqual(await asked(id), ['text: The code did not finish within 3 minutes in my browser, so it was stopped']);
});

test('an error of the code is as before: Stopped with an error, and Ask Sleutel to fix it', async () => {
  await put(ui, '#error NameError: name \'x\' is not defined');
  await run(0);
  const r = await result(0);
  assert.match(r.meta, /^Stopped with an error in your browser/);
  assert.deepEqual([r.err, r.gone, r.buttons], ["NameError: name 'x' is not defined", '', ['Run again', 'Ask Sleutel to fix it']]);
});

// The output and the error go in a code block whose fence is longer than any run of backticks the code printed, so a
// line of ``` in the output cannot end it: a link the code printed after it is not read by the link reader.
test('output that prints a line of ``` stays one code block when sent: a link after it is not read', async () => {
  const id = await put(ui, 'print("# Report")\nprint("```")\nprint("see https://example.test/report-page")\nprint("```python")\nprint("x = 1")\n#error bad ``` here');
  await run(0); await result(0);
  let sent;
  const fetched = await fetchesDuring(async () => { sent = await sendFrom(0, 'Ask Sleutel to fix it'); });
  assert.deepEqual(fetched, [], 'the link reader was asked nothing');
  assert.equal(JSON.parse(sent).map(b => b.text || '').join('\n'), 'The code stopped with an error. Fix it and give the complete corrected code.'
    + '\n\nOutput:\n````\n# Report\n```\nsee https://example.test/report-page\n```python\nx = 1\n````\n\nError:\n````\nbad ``` here\n````');
  assert.deepEqual(await asked(id), ['text: The code stopped with an error']);
});

// The 3-minute limit counts from the run's turn, while Python and its packages load as well: reached before the code
// began, Python did not load in time, and the code never ran, so nothing asks the model to change it. Changed on purpose
// by IMPROVE5 (note 22, n3): the load was slow, not unreachable, so the box says so (end 'slow'); on 018f304 it said
// the host could not be reached (end 'load'). A load that failed keeps 'load' and its words (the test above). The page's
// clock runs the 3 minutes; the stand-in of Pyodide takes a minute of real time to load.
const SLOW = 'Python did not finish loading within 3 minutes: cdn.jsdelivr.net answered too slowly. Choose Run again once the connection is faster.';
test('the time limit reached while Python still loads says that it loaded too slowly, and asks nothing of the model', async () => {
  const slow = await open(app); await slow.use('anthropic', 'claude-haiku-5-5');
  await fakePyodide(slow.ctx, { delay: 60000 });
  try {
    await slow.page.clock.install();
    await slow.reload();
    const id = await put(slow, 'print("never")\n#file made.txt early');
    await run(0, slow);
    await slow.page.waitForFunction(() => /Loading|Starting/.test((document.querySelector('#thread .run-status') || {}).textContent || ''));
    await slow.page.clock.fastForward('03:01');
    const r = await result(0, slow);
    assert.deepEqual([r.gone, r.meta, r.buttons, r.out, r.err], [SLOW, 'Did not run', ['Run again'], '', '']);
    const [kept] = Object.values(await slow.sl(id => window.__sl.chats.find(c => c.id === id).messages[1].runs, id));
    assert.deepEqual([kept.end, kept.err], ['slow', '']);
    assert.equal(await slow.page.locator('#replyNews').textContent(), SLOW, 'the news of the run uses its words');
  } finally { await slow.close(); }
});

// Keyboard: the box is drawn anew as a run starts and ends, and the focus stays in it: on the button of the same name,
// else on Run again (after Stop), or on Stop (after Run again, while it runs).
test('Stop and Run again by keyboard keep the focus in the box of the run', async () => {
  await put(ui, 'print("begun")\n#sleep 1500');
  await run(0); await status(0, 'Running…');
  const focused = () => page.evaluate(() => { const a = document.activeElement, b = document.querySelector('#thread .run-out'); return b && b.contains(a) ? a.textContent : (a ? a.tagName : 'none'); });
  await page.locator('#thread .run-status button', { hasText: 'Stop' }).focus();
  await page.keyboard.press('Enter');
  assert.equal((await result(0)).gone, 'You stopped the code.');
  assert.equal(await focused(), 'Run again', 'after Stop the focus is on Run again');
  await page.keyboard.press('Enter');
  await status(0, 'Running…');
  assert.equal(await focused(), 'Stop', 'while it runs again, on Stop');
  await page.waitForFunction(() => /begun/.test(((document.querySelector('#thread .run-out .run-text')) || {}).textContent || ''), null, { timeout: 30000 });
  assert.equal((await result(0)).meta.replace(/, \d+\.\d s$/, ''), 'Ran in your browser');
  assert.equal(await focused(), 'Run again', 'and once it ran, on Run again');
});

// The real Pyodide: a package that cannot be fetched is Python that could not be loaded, not an error of the code; the
// worker's own line for charts (matplotlib) never makes an error of code that merely has .plot( in it.
const realPyodide = async t => {
  const first = PYODIDE + 'pyodide.js', kept = fs.existsSync(path.join(CDN, encodeURIComponent(first)));
  const why = kept ? '' : await fromCdn(first, 5000).then(r => r.status === 200 ? '' : `${first} answered ${r.status}`, e => `${first} did not answer within 5 s: ${e.message}`);
  if (why) { t.skip(why); return null; }
  const real = await open(app); await real.use('anthropic', 'claude-haiku-5-5');
  return real;
};
test('real Pyodide: a package that cannot be fetched says Python could not be loaded, with Run again alone', async t => {
  const real = await realPyodide(t); if (!real) return;
  const blocked = [];
  await real.ctx.route(/\/pyodide\/v0\.26\.4\/full\/(numpy|openblas)[^/]*$/, r => { blocked.push(r.request().url()); return r.abort('internetdisconnected'); });
  try {
    await put(real, 'import numpy\nprint(numpy.__version__)'); await run(0, real);
    const r = await result(0, real, 240000);
    assert.ok(blocked.length, 'numpy was asked for');
    assert.deepEqual([r.gone, r.meta, r.buttons, r.err], [LOAD, 'Did not run', ['Run again'], '']);
  } finally { await real.close(); }
});
test('real Pyodide: code with .plot( of its own runs, and pandas without matplotlib is an error of the code', async t => {
  const real = await realPyodide(t); if (!real) return;
  try {
    await put(real, 'class Graph:\n    def plot(self):\n        print("drawn")\nGraph().plot()', 'import pandas as pd\npd.DataFrame({"a": [1, 2]}).plot()');
    await run(0, real);
    const own = await result(0, real, 240000);
    assert.deepEqual([own.out, own.err, own.buttons], ['drawn\n', '', ['Run again', 'Send the result to Sleutel']]);
    assert.match(own.meta, /^Ran in your browser/);
    await run(1, real);
    const pandas = await result(1, real, 240000);
    assert.match(pandas.err, /matplotlib/);
    assert.match(pandas.meta, /^Stopped with an error in your browser/);
    assert.deepEqual([pandas.gone, pandas.buttons], ['', ['Run again', 'Ask Sleutel to fix it']]);
  } finally { await real.close(); }
});
test('Send the result by keyboard: after the reply the focus is back on the button, in the reply drawn anew', async () => {
  await put(ui, 'print("forty-two")');
  await run(0); await result(0);
  await page.locator('#thread .run-row button', { hasText: 'Send the result to Sleutel' }).focus();
  await page.keyboard.press('Enter');
  await ui.reply();
  await sleep(300);
  assert.deepEqual(await page.evaluate(() => { const a = document.activeElement, b = document.querySelector('#thread .run-out'); return [!!b && b.contains(a), a.textContent]; }),
    [true, 'Send the result to Sleutel']);
});

// IMPROVE5 note 22 (gui-1, n2 of the review of 1b71d6a): on a touch screen the buttons under a result (the file it made,
// Run again, Send the result to Sleutel, Ask Sleutel to fix it or about it) are 40 px high, as the buttons of the head of
// a code block are. Seen failing at 018f304: 26 px (the probe verify1/v-gui12 of the review).
test('on a touch screen the buttons under a result are at least 40 px high', async () => {
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } });
  await phone.use('anthropic', 'claude-haiku-5-5');
  await fakePyodide(phone.ctx);
  try {
    await put(phone, 'print("forty-two")\n#file report.csv a,b', '#error NameError: x');
    await run(0, phone); await result(0, phone);
    await run(1, phone); await result(1, phone);
    const sizes = await phone.page.evaluate(() => [...document.querySelectorAll('#thread .run-out .run-row button')].map(b => [b.textContent, Math.round(b.getBoundingClientRect().height)]));
    assert.deepEqual(sizes.map(([t]) => t), ['⤓ report.csv', 'Run again', 'Send the result to Sleutel', 'Run again', 'Ask Sleutel to fix it']);
    assert.deepEqual(sizes.filter(([, h]) => h < 40), [], 'every button is at least 40 px high: ' + JSON.stringify(sizes));
  } finally { await phone.close(); }
});

// After Send the result to Sleutel of the second of two blocks in a reply, pressed with the keyboard, the focus is on the
// second block's button once the question is in and the reply drawn anew (ui/thread.js focusOn keeps which of the
// buttons of that name had it). Seen failing at 018f304: the focus went to the first block's button (the probe r1-two-runs
// of the check of IMPROVE4 step 2).
test('Send the result of the second of two blocks by keyboard: the focus comes back to the second block', async () => {
  await put(ui, 'print("first")', 'print("second")');
  await run(0); await result(0);
  await run(1); await result(1);
  await page.locator('#thread .run-out').nth(1).locator('.run-row button', { hasText: 'Send the result to Sleutel' }).focus();
  await page.keyboard.press('Enter');
  await ui.reply();
  await sleep(300);
  assert.deepEqual(await page.evaluate(() => { const a = document.activeElement, boxes = [...document.querySelectorAll('#thread .run-out')], b = a && a.closest('.run-out');
    return [boxes.indexOf(b), a.textContent]; }), [1, 'Send the result to Sleutel']);
});
