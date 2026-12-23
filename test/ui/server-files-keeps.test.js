'use strict';
// The files Sleutel keeps on its server (web/app/core/stored.js) do what the same files did in the chat: a request that
// holds a stored text still fits, a work plan sees the pictures of the chat, a picture added as a screenshot is stored
// like an attached one, a PDF read under the privacy mask is not read again after a reload, a file that went to the
// computer does not go there again, and a server that answers with an error page for a while (an update restarting the
// API) or cannot be reached keeps nothing waiting long. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/server-files-keeps.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto'), fs = require('fs'), zlib = require('zlib');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
const seen = [];                                     // every request of the page to /api/files: [method, path]
before(async () => {
  app = await stack({ env: { FILES_MIN_FREE_MB: '0' } }); ui = await open(app); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
  page.on('request', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/files')) seen.push([r.method(), u.pathname]); });
  await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// A picture the browser can draw (random pixels, stored without compression): about 1 MB at 600 x 580.
function png(w, h) {
  const raw = crypto.randomBytes((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const chunk = (type, data) => {
    const len = Buffer.alloc(4), crc = Buffer.alloc(4), td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([len, td, crc]);
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}
// A PDF of one page with these lines of text, and a comment in front that makes it large enough to be kept on the server.
function bigPdf(lines, pad) {
  const stream = 'BT /F1 12 Tf 50 750 Td 14 TL ' + lines.map(l => `(${l.replace(/[\\()]/g, '\\$&')}) Tj T*`).join(' ') + ' ET';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n%' + crypto.randomBytes(pad).toString('hex').slice(0, pad) + '\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + at.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const PNG = png(600, 580), B64 = PNG.toString('base64');
const until = async (what, check, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain for ' + what); await sleep(150); } };
const all = () => app.model.requests;
const sent = () => all().filter(r => r.body && r.body.stream);
const imagesIn = r => r.body.messages.flatMap(m => Array.isArray(m.content) ? m.content : []).filter(b => b.type === 'image').map(b => b.source.data);
const userText = r => r.body.messages.filter(m => m.role === 'user').flatMap(m => Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]).map(b => b.text || '').join('\n');
async function attach(p, files) { const n = await p.locator('#chips .chip').count(); await p.setInputFiles('#file', files); await p.waitForFunction(k => document.querySelectorAll('#chips .chip').length === k, n + [].concat(files).length, { timeout: 60000 }); }
async function newChat(p = page) { await p.waitForSelector('#send[aria-label="Send message"]'); await p.click('#newChat'); }
const chatId = (p = page) => p.evaluate(() => window.__sl.current().id);
const blockAt = (id, i = 0) => page.evaluate(([id, i]) => { const c = window.__sl.chats.find(x => x.id === id); return c && c.messages[i] && c.messages[i].content[0]; }, [id, i]);
const stored = async (id, i = 0, ms = 30000) => until(`the reference of message ${i}`, async () => { const b = await blockAt(id, i); return b && b.stored && b; }, ms);
const openChat = id => page.evaluate(id => window.__sl.openChat(id), id);
const steps = () => page.locator('.msg-assistant').last().locator('.step-row').evaluateAll(rows => rows.map(r => [...r.querySelectorAll('.step-label, .step-sub')].map(x => x.textContent).join(' | ')));
// A failed upload is tried again after 30 s; here after a second, so that a test need not wait for it.
const soonAgain = () => page.evaluate(async () => { const { AGAIN } = await import('/app/core/stored.js'); AGAIN[0] = 1000; });

test('a large text of an earlier message whose JSON is larger than its bytes still makes the request fit', async () => {
  // Every quote and line end of a CSV takes two characters in the JSON of the request.
  const row = '"1234","5678","abc"\r\n', body = row.repeat(Math.ceil(330000 / row.length));
  await newChat();
  await attach(page, { name: 'quoted.csv', mimeType: 'text/csv', buffer: Buffer.from(body) });
  await ui.say('say: Got the table.');
  await ui.reply(/Got the table/);
  const id = await chatId();
  assert.equal((await stored(id)).stored.kind, 'text');
  await ui.reload(); await openChat(id);
  const LIMIT = 400000;
  await ui.sl(l => { window.__sl.FIT.limit = l; }, LIMIT);
  try { await ui.say('say: Again.'); await ui.reply(/Again/); }
  finally { await ui.sl(() => { window.__sl.FIT.limit = 30e6; }); }
  const size = JSON.stringify(sent().pop().body.messages).length;
  assert.ok(size <= LIMIT, `the request holds ${size} characters, over the limit of ${LIMIT}`);
  assert.deepEqual((await steps()).filter(s => /^Made smaller/.test(s)), ['Made smaller to send it in one request | 1 file of earlier messages left out']);
});

test('when the request is made to fit before and after the stored files are back, the step counts each file left out once', async () => {
  // Two quoted CSVs of earlier messages: the fit by the estimate leaves one out, the fit with the bytes back the other.
  const row = '"1234","5678","abc"\r\n', body = row.repeat(Math.ceil(330000 / row.length));
  await newChat();
  for (const k of [1, 2]) {
    await attach(page, { name: `t${k}.csv`, mimeType: 'text/csv', buffer: Buffer.from(body.replace('abc', 'ab' + k)) });
    await ui.say(`say: Table ${k}.`); await ui.reply(new RegExp(`Table ${k}`));
  }
  const id = await chatId();
  await stored(id, 0, 60000); await stored(id, 2, 60000);
  await ui.reload(); await openChat(id);
  const LIMIT = 420000;
  await ui.sl(l => { window.__sl.FIT.limit = l; }, LIMIT);
  try { await ui.say('say: Again.'); await ui.reply(/Again/); }
  finally { await ui.sl(() => { window.__sl.FIT.limit = 30e6; }); }
  const size = JSON.stringify(sent().pop().body.messages).length;
  assert.ok(size <= LIMIT, `the request holds ${size} characters, over the limit of ${LIMIT}`);
  assert.deepEqual((await steps()).filter(s => /^Made smaller/.test(s)), ['Made smaller to send it in one request | 2 files of earlier messages left out']);
});

test('the request that makes a work plan sees a stored picture of an earlier message', async () => {
  await newChat();
  await attach(page, { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
  await ui.say('say: Got the picture.');
  await ui.reply(/Got the picture/);
  await stored(await chatId());
  const from = all().length;
  await ui.sl(() => { const S = window.__sl.S; S.planMode = true; window.__sl.saveSettings(); });
  try { await ui.say('say: Plan it.'); await ui.reply(/Plan it/); }
  finally { await ui.sl(() => { const S = window.__sl.S; S.planMode = false; window.__sl.saveSettings(); }); }
  const plan = all().slice(from).find(r => r.body && JSON.stringify(r.body.system || '').includes('You plan work for a chat assistant'));
  assert.ok(plan, 'a plan was asked for');
  assert.deepEqual(imagesIn(plan), [B64], 'with the picture itself');
});

test('a large picture added the way a screenshot is added goes to the server like an attached one', async () => {
  await newChat();
  await ui.sl(b64 => { const name = 'Screenshot 10:00.png'; window.__sl.app.pendingFiles.push({ name, preview: 'data:image/png;base64,' + b64, block: { type: 'image', fileName: name, source: { type: 'base64', media_type: 'image/png', data: b64 } } }); }, B64);
  await ui.say('say: A screenshot.');
  await ui.reply(/A screenshot/);
  assert.deepEqual(imagesIn(sent().pop()), [B64]);
  const ref = await stored(await chatId(), 0, 20000);
  assert.deepEqual([ref.fileName, ref.stored.kind, ref.stored.size], ['Screenshot 10:00.png', 'image', PNG.length]);
});

test('an error page of the server while the API restarts does not turn the store off for the rest of the page load', async () => {
  // nginx answers 502 with a page of its own while the API restarts (an update): the first time the page asks for the store,
  // which it does once it is in sync with the server after a load (core/stored.js removeGone).
  let bad = 0;
  const restarting = r => !bad++ ? r.fulfill({ status: 502, contentType: 'text/html', body: '<html><body>502 Bad Gateway</body></html>' }) : r.fallback();
  const LIMITS = /\/api\/files\?chat=limits$/;
  await page.route(LIMITS, restarting);
  await ui.reload();
  await soonAgain();
  try {
    await newChat();
    await attach(page, { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
    await ui.say('say: During a restart.');
    await ui.reply(/During a restart/);
    const ref = await stored(await chatId(), 0, 30000);
    assert.equal(ref.stored.size, PNG.length);
    assert.ok(bad >= 2, 'the store was asked again');
  } finally { await page.unroute(LIMITS, restarting); await ui.reload(); }
});

test('an error page in answer to a part is tried again, and the file still goes up', async () => {
  let bad = 0;
  const once = r => r.request().method() === 'PUT' && /\/api\/files\/[^/]+\/[^/]+\/\d+$/.test(new URL(r.request().url()).pathname) && !bad++
    ? r.fulfill({ status: 502, contentType: 'text/html', body: '<html><body>502 Bad Gateway</body></html>' }) : r.fallback();
  await page.route('**/api/files/**', once);
  try {
    await newChat();
    await attach(page, { name: 'photo.png', mimeType: 'image/png', buffer: PNG });
    await ui.say('say: A part goes again.');
    await ui.reply(/A part goes again/);
    const ref = await stored(await chatId(), 0, 30000);
    assert.equal(ref.stored.size, PNG.length);
    assert.equal(bad > 1, true, 'the part was sent again');
  } finally { await page.unroute('**/api/files/**', once); }
});

test('under the privacy mask a PDF read on this device is not read again after a reload, also when the PDF reader cannot be had', async t => {
  const REPORT = bigPdf(['Quarterly report: the hedge budget is 400 euro.'], 300000);
  const forNames = r => JSON.stringify(r.body).includes('List the personal names');
  app.model.script(r => forNames(r) ? { text: '[]' } : null);
  await ui.use('local', 'local-test-model');
  await ui.use('anthropic', 'claude-haiku-5-5');
  await ui.sl(() => { const S = window.__sl.S; S.mask.on = true; S.mask.detect = true; window.__sl.saveSettings(); });
  const cut = r => r.abort('internetdisconnected');
  try {
    await newChat();
    await attach(page, { name: 'report.pdf', mimeType: 'application/pdf', buffer: REPORT });
    await ui.say('say: Got the report.');
    await ui.reply(/Got the report/);
    if (!/hedge budget/.test(userText(sent().pop()))) return t.skip('the PDF reader could not be had from its CDN');
    const id = await chatId(), ref = await stored(id);
    assert.equal(ref.localText.replace(/--- page \d+ ---/g, '').trim(), 'Quarterly report: the hedge budget is 400 euro.', 'the reference keeps the text read on this device');
    await sleep(2500);                                  // the chat is saved and pushed
    await ui.reload();
    // The PDF reader is out of reach now (its CDN down, or a phone without it).
    await page.route(/pdf\.js|pdfjs/, cut);
    await openChat(id);
    const from = seen.length;
    await ui.say('say: And the budget?');
    await ui.reply(/And the budget/);
    assert.match(userText(sent().pop()), /<file name="report\.pdf" note="PDF text read on the user's device; private values replaced">\n--- page 1 ---\nQuarterly report: the hedge budget is 400 euro\./);
    assert.deepEqual(seen.slice(from).filter(([m, p]) => m === 'GET' && p.startsWith(`/api/files/${id}/`)), [], 'the PDF was not fetched again');
  } finally {
    await page.unroute(/pdf\.js|pdfjs/, cut); app.model.script(null);
    await ui.sl(() => { const S = window.__sl.S; S.mask.on = false; S.localUrl = ''; window.__sl.saveSettings(); });
    await ui.use('anthropic', 'claude-haiku-5-5');
  }
});

test('a file that went to the computer is not sent there again once the chat holds its reference', async () => {
  // A stand-in for the sandbox: what each command sends along is enough here.
  const SANDBOX = { images: [{ key: 'base', title: 'Base' }], nets: ['none', 'limited', 'open'], storage: ['ram', 'disk'], features: ['packages', 'workdir'], defaults: {}, limits: {}, sandboxes: [] };
  const DONE = { env: 'default', box: 'stand-in', gen: 'g1', up: 'u1', stdout: 'done\n', stderr: '', exit: 0, ms: 5, files: [] };
  const runs = [], status = r => r.fulfill({ contentType: 'application/json', body: JSON.stringify(SANDBOX) });
  const run = async r => { runs.push(r.request().postDataJSON()); await r.fulfill({ contentType: 'application/json', body: JSON.stringify(DONE) }); };
  await page.route('**/api/sandbox/status', status);
  await page.route('**/api/sandbox/run', run);
  await ui.sl(() => { const S = window.__sl.S; S.sandbox.on = true; S.sandbox.approve = 'never'; window.__sl.saveSettings(); window.__sl.renderModes(); });
  try {
    await newChat();
    await attach(page, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('line of notes\n'.repeat(25000)) });
    await ui.say('run: wc -l /workspace/data/notes.txt'); await ui.reply();
    await stored(await chatId());
    await ui.say('run: ls /workspace/data'); await ui.reply();
    assert.deepEqual(runs.map(r => (r.files || []).map(f => f.name)), [['notes.txt'], []], 'the file went once');
  } finally {
    await ui.sl(() => { const S = window.__sl.S; S.sandbox.on = false; window.__sl.saveSettings(); window.__sl.renderModes(); });
    await page.unroute('**/api/sandbox/run', run); await page.unroute('**/api/sandbox/status', status);
  }
});

test('with the store out of reach, a message, a branch and an export try one file, not every file in turn', async () => {
  await newChat();
  for (let k = 0; k < 3; k++) {
    await attach(page, { name: `p${k}.png`, mimeType: 'image/png', buffer: png(500, 400) });
    await ui.say(`say: Picture ${k}.`); await ui.reply(new RegExp(`Picture ${k}`));
  }
  const id = await chatId();
  for (let k = 0; k < 3; k++) await stored(id, 2 * k);
  await ui.reload(); await openChat(id);                // nothing of the pictures in the memory of the page
  const away = r => r.abort('connectionrefused');
  await page.route('**/api/files/**', away);
  const tried = from => new Set(seen.slice(from).filter(([m, p]) => p.startsWith('/api/files/') && m !== 'DELETE').map(([, p]) => p.split('/').slice(4, 5)[0] || p)).size;
  try {
    // A message: the pictures of earlier messages are left out, each said, and only the first one is asked for.
    let from = seen.length;
    await ui.say('say: Without the server.'); await ui.reply(/Without the server/, 120000);
    assert.deepEqual(imagesIn(sent().pop()), []);
    assert.deepEqual(await steps(), ['Sent without files of earlier messages | p0.png, p1.png, p2.png: could not be fetched from the Sleutel server']);
    assert.equal(tried(from), 1, 'one file was tried');
    // A branch opens at once, and says which files could not be copied.
    from = seen.length;
    const t0 = Date.now();
    await page.locator('.msg-assistant').last().getByRole('button', { name: 'Branch from here' }).click();
    await page.waitForFunction(id => window.__sl.current() && window.__sl.current().id !== id, id, { timeout: 20000 });
    assert.ok(Date.now() - t0 < 15000, `the branch took ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    assert.match(await page.textContent('#toast'), /^Branched into a new chat\. p0\.png, p1\.png, p2\.png could not be copied \(the Sleutel server could not be reached\)/);
    assert.equal(new Set(seen.slice(from).filter(([m]) => m === 'PUT').map(([, p]) => p)).size, 1, 'one copy was tried');
    // An export keeps the references of the files it could not fetch, and asks for one.
    await openChat(id);
    from = seen.length;
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }),
      page.evaluate(async () => { const { exportChats } = await import('/app/ui/backup.js'); await exportChats(); })]);
    const out = JSON.parse(fs.readFileSync(await dl.path(), 'utf8')), c = out.chats.find(x => x.id === id);
    assert.deepEqual(c.messages.filter(m => m.role === 'user').map(m => !!m.content[0].stored), [true, true, true, false]);
    assert.equal(tried(from), 1, 'one file was tried');
  } finally { await page.unroute('**/api/files/**', away); }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
