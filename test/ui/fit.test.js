'use strict';
// A message too large for one request to the service still goes (web/app/sandbox/fit.js): what came with earlier
// messages is left out first, a PDF goes as the text read from it, what is still too large goes in part, and with the
// computer on the whole file is there for the model to read in parts. The limit is made small here (window.__sl.FIT).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui, start;
const CDN = /^https:\/\/(cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net)\//, cdnDown = [];
before(async () => {
  app = await stack(); ui = await open(app);
  const background = () => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }); };
  await ui.ctx.addInitScript(background); await ui.sl(background);
  ui.page.on('requestfailed', r => { if (CDN.test(r.url())) cdnDown.push(r.url()); });
  await ui.page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));
  await ui.use('anthropic', 'claude-sonnet-5');
  start = await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); return JSON.stringify(S); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const LIMIT = 200000;
async function fresh(set = {}, limit = LIMIT) {
  app.model.script(null);
  await ui.page.keyboard.press('Escape');
  await ui.page.waitForSelector('#send[aria-label="Send message"]');
  await ui.sl(([was, more, limit]) => {
    const S = window.__sl.S; Object.keys(S).forEach(k => delete S[k]); Object.assign(S, JSON.parse(was));
    for (const [k, v] of Object.entries(more)) S[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...S[k], ...v } : v;
    window.__sl.saveSettings(); window.__sl.FIT.limit = limit;
  }, [start, set, limit]);
  await ui.page.click('#newChat');
  app.model.requests.length = 0;
}
after(async () => { if (ui) await ui.sl(async () => { window.__sl.FIT.limit = 30e6; window.__sl.FIT.text = (await import('/app/ui/attachments.js')).TEXT_SEND; }).catch(() => {}); });

const chats = () => app.model.requests.filter(r => r.body.stream);
// The blocks of the last message of the user in a request to the service.
const lastBlocks = r => { const m = r.body.messages.filter(x => x.role === 'user').pop(); return Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content }]; };
const allText = r => JSON.stringify(r.body.messages);
const answer = () => ui.page.locator('.msg-assistant').last();
const steps = () => answer().locator('.step-row').evaluateAll(rows => rows.map(r => [...r.querySelectorAll('.step-label, .step-sub')].map(x => x.textContent).join(' | ')));
async function attach(name, mimeType, buffer) { await ui.page.setInputFiles('#file', { name, mimeType, buffer }); await ui.page.locator('#chips .chip', { hasText: name }).waitFor(); }
const lines = (word, n) => Array.from({ length: n }, (_, i) => `${word} line ${String(i).padStart(6, '0')} of the file.`).join('\n');
function pdf(textLines) {
  const stream = 'BT /F1 12 Tf 50 750 Td 14 TL ' + textLines.map(l => `(${l.replace(/[\\()]/g, '\\$&')}) Tj T*`).join(' ') + ' ET';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const at = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  // padding that makes the PDF large while its text stays short (a scan or pictures do that in a real one)
  out += `% ${'x'.repeat(250000)}\n`;
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + at.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

test('a message too large for one request goes all the same: the files of earlier messages are left out first, and the chat keeps them', async () => {
  await fresh();
  await attach('first.txt', 'text/plain', Buffer.from(lines('First', 3000)));           // about 100 kB
  await ui.say('say: Keep the first file.');
  await ui.reply(/Keep the first file/);
  assert.ok(allText(chats()[0]).includes('First line 002999'), 'it fitted: it went whole');
  await attach('second.txt', 'text/plain', Buffer.from(lines('Second', 4000)));         // about 150 kB: both no longer fit
  await ui.say('say: And the second one.');
  await ui.reply(/And the second one/);
  const r = chats()[1];
  assert.ok(allText(r).length < LIMIT, 'the request fits');
  assert.ok(!allText(r).includes('First line 002999'), 'the first file is left out');
  assert.match(allText(r), /first\.txt \(\d+ kB\), attached to an earlier message, is left out of this request to keep it small enough to send\./);
  assert.ok(allText(r).includes('Second line 003999'), 'the file of this message goes whole');
  assert.deepEqual(await steps(), ['Made smaller to send it in one request | 1 file of earlier messages left out']);
  // the chat still holds the first file as it was attached
  assert.ok(await ui.sl(() => JSON.stringify(window.__sl.current().messages[0]).includes('First line 002999')));
});

test('a text file too large on its own goes in part, its start and its end, and the model is told', async () => {
  await fresh();
  await attach('big.txt', 'text/plain', Buffer.from(lines('Big', 9000)));                 // about 320 kB
  await ui.say('say: What is in it?');
  await ui.reply(/What is in it/);
  const [r] = chats(), text = lastBlocks(r).map(b => b.text || '').join('\n');
  assert.ok(allText(r).length < LIMIT, 'the request fits');
  assert.ok(text.includes('Big line 000000') && text.includes('Big line 008999'), 'its start and its end');
  assert.match(text, /characters left out here: the message was too large to send whole\. Tell the user that only the start and the end of the file were sent\./);
  assert.match(text, /note="only part of the file: it was too large to send whole"/);
  assert.deepEqual(await steps(), ['Made smaller to send it in one request | big.txt sent in part, its start and end']);
});

test('a PDF too large to send goes as the text read from it on this device', async t => {
  await fresh();
  await attach('report.pdf', 'application/pdf', pdf(['Quarterly report: the hedge budget is 400 euro.']));
  await ui.say('say: Summarise the report.');
  await ui.reply(/Summarise the report/);
  if (cdnDown.length) return t.skip('the PDF reader could not be fetched from its CDN: ' + cdnDown[0]);
  const [r] = chats(), blocks = lastBlocks(r);
  assert.deepEqual(blocks.filter(b => b.type === 'document'), [], 'the PDF itself did not go');
  assert.match(blocks.map(b => b.text || '').join('\n'), /note="text read from the PDF on this device: the PDF itself was too large to send"[\s\S]*the hedge budget is 400 euro/);
  assert.deepEqual(await steps(), ['Made smaller to send it in one request | report.pdf sent as the text read from it']);
});

test('when the service still says the message is too large, it is sent once more at half the size', async () => {
  await fresh({}, 30e6);                                                                   // the limit of the page is not reached
  // a service, or a site on the way, that takes at most 100 kB
  app.model.script(r => r.body.stream && JSON.stringify(r.body).length > 100000 ? { error: { status: 413, message: 'request_too_large' } } : null);
  await attach('notes.txt', 'text/plain', Buffer.from(lines('Notes', 4000)));             // about 150 kB
  await ui.say('say: Read my notes.');
  await ui.reply(/Read my notes/);
  const [first, second] = chats();
  assert.ok(JSON.stringify(first.body).length > 100000 && JSON.stringify(second.body).length <= 100000, 'the second request is smaller');
  const t2 = allText(second);
  assert.ok(t2.includes('Notes line 000000') && t2.includes('characters left out here') && t2.includes('Notes line 003999'), 'its start and its end');
  assert.deepEqual(await steps(), ['Made smaller to send it in one request | notes.txt sent in part, its start and end']);
  assert.equal(await answer().locator('.msg-error').count(), 0);
});

test('when nothing can be left out, the error says what can still be done', async () => {
  await fresh({}, 30e6);
  app.model.script(r => r.body.stream ? { error: { status: 413, message: 'request_too_large' } } : null);
  await ui.say('say: A short question.');
  await ui.reply();
  assert.equal(await answer().locator('.msg-error').innerText(), 'The message is still too large for Anthropic, also after leaving out and shortening what could be. Remove an attachment, or turn on the computer (+ › Computer): large files then go there.');
});

test('with the computer on, a file too large to send is put there, and the model reads it there', { skip: process.env.SLEUTEL_RUNNER_URL ? false : 'no sandbox runner' }, async () => {
  await fresh({ sandbox: { on: true, approve: 'never' } });
  await attach('big.txt', 'text/plain', Buffer.from(lines('Big', 9000)));
  await ui.say('run: wc -l /workspace/data/big.txt && tail -n 1 /workspace/data/big.txt');
  await ui.reply(/Result:/, 120000);
  const [r] = chats(), text = lastBlocks(r).map(b => b.text || '').join('\n');
  assert.match(text, /The whole file is on the computer at \/workspace\/data\/big\.txt: read the rest there with commands\./);
  assert.match(text, /note="only part of the file: the whole file is on the computer"/);
  // the whole file reached the computer: the command saw all of its lines, also the last one
  assert.match(await answer().innerText(), /8999 \/workspace\/data\/big\.txt[\s\S]*Big line 008999 of the file\./);
  assert.equal((await steps())[0], 'Made smaller to send it in one request | big.txt on the computer, with its start and end in the message');
});

// One attached text goes to the model in part when it is longer than FIT.text (ui/attachments.js TEXT_SEND): its start and
// its end, the same in every request, while the chat keeps it whole. A test lowers the number for itself.
const textCap = n => ui.sl(async n => { window.__sl.FIT.text = n === null ? (await import('/app/ui/attachments.js')).TEXT_SEND : n; return window.__sl.FIT.text; }, n);
const fileBlock = (r, name) => r.body.messages.filter(m => m.role === 'user' && Array.isArray(m.content)).flatMap(m => m.content).find(b => typeof b.text === 'string' && b.text.startsWith(`<file name="${name}"`));
const toastNow = () => ui.page.evaluate(() => { const t = document.getElementById('toast'); return (t.querySelector('.toast-text') || t).textContent; });

test('one long text goes in part in every request, the chat keeps it whole', async () => {
  await fresh({}, 30e6);
  try {
    await textCap(50000);
    const whole = lines('Long', 6667);                                                       // about 200,000 characters
    await attach('long.txt', 'text/plain', Buffer.from(whole));
    await ui.say('say: Read the long file.');
    await ui.reply(/Read the long file/);
    const first = fileBlock(chats()[0], 'long.txt').text;
    assert.ok(first.length < 52000, `the request holds part of it: ${first.length}`);
    assert.ok(first.includes('Long line 000000') && first.includes('Long line 006666'), 'its start and its end');
    assert.match(first, /characters left out here: the file is too long to send whole\. Tell the user that only the start and the end of the file were sent\./);
    assert.match(first, /note="only part of the file: it is too long to send whole"/);
    assert.deepEqual(await steps(), ['Made smaller to send it in one request | long.txt sent in part, its start and end']);
    // the chat keeps it whole
    const kept = await ui.sl(() => JSON.stringify(window.__sl.current().messages[0]));
    assert.ok(kept.includes('Long line 003333') && kept.includes('Long line 006666') && !kept.includes('characters left out'), 'the chat holds all of it');
    // the next message sends the same cut of it (prompt caching keeps working)
    await ui.say('say: And once more.');
    await ui.reply(/And once more/);
    assert.equal(fileBlock(chats()[1], 'long.txt').text, first);
    assert.deepEqual(await steps(), ['Made smaller to send it in one request | long.txt sent in part, its start and end']);
    // cut again by the size of the request: said once, by what that did, with one line of what was left out
    await fresh({}, 100000);
    await textCap(150000);
    await attach('long.txt', 'text/plain', Buffer.from(whole));
    await ui.say('say: Read it again.');
    await ui.reply(/Read it again/);
    const again = fileBlock(chats()[0], 'long.txt').text;
    assert.ok(JSON.stringify(chats()[0].body.messages).length < 100000, 'the request fits');
    assert.ok(again.includes('Long line 000000') && again.includes('Long line 006666'));
    assert.equal(again.match(/characters left out here/g).length, 1, again.slice(0, 200));
    assert.deepEqual(await steps(), ['Made smaller to send it in one request | long.txt sent in part, its start and end']);
  } finally { await textCap(null); }
});

test('a 6 MB CSV is attached whole and goes as 400,000 characters', async () => {
  await fresh({}, 30e6);                                                                     // the limit of the page is not in the way
  const cap = await textCap(null);
  assert.equal(cap, 400000, 'TEXT_SEND as shipped');
  const row = i => `${String(i).padStart(7, '0')},Row ${String(i).padStart(7, '0')},${String(i % 1000).padStart(3, '0')}.50`;
  const csv = 'id,name,amount\n' + Array.from({ length: 222223 }, (_, i) => row(i)).join('\n');       // about 6 MB
  await attach('data.csv', 'text/csv', Buffer.from(csv));
  assert.equal(await toastNow(), `data.csv has ${csv.length.toLocaleString('en-US')} characters. The model gets its start and its end, 400,000 characters in all; with the computer on, it can read the whole file there.`);
  await ui.say('say: Sum the amounts.');
  await ui.reply(/Sum the amounts/);
  const sent = fileBlock(chats()[0], 'data.csv').text, inner = sent.replace(/^<file [^>]*>\n/, '').replace(/\n<\/file>$/, '');
  const line = (inner.match(/\n\n\[… [\d,]+ characters left out here: the file is too long to send whole\.[^\]]*\]\n\n/) || [''])[0];
  assert.ok(line, 'the line of what was left out');
  // its start and its end, 400,000 characters in all at most: each part ends where a line does, so a little less
  assert.ok(inner.length - line.length <= 400000 && inner.length - line.length > 398000, `its start and its end, about 400,000 characters in all: ${inner.length - line.length}`);
  assert.ok(inner.startsWith('id,name,amount\n0000000,Row 0000000,000.50') && inner.endsWith(row(222222)), 'its start and its end');
  assert.deepEqual(await steps(), ['Made smaller to send it in one request | data.csv sent in part, its start and end']);
  // the chat keeps it whole: in its block, or as the reference to the file on the Sleutel server once it went there
  const kept = await ui.sl(() => { const b = window.__sl.current().messages[0].content.find(x => x.fileName === 'data.csv'); return b.stored ? { size: b.stored.size } : { length: b.text.length, end: b.text.slice(-40) }; });
  if (kept.size !== undefined) assert.equal(kept.size, Buffer.byteLength(csv));
  else { assert.ok(kept.length > csv.length); assert.ok(kept.end.includes(row(222222))); }
});

test('a PDF over 24 MB is attached and goes as the text read from it', async t => {
  await fresh({}, 30e6);
  const small = pdf(['Annual report: the pond budget is 900 euro.']).toString('latin1'), pad = 25 * 1024 * 1024;
  // the padding of the helper made 25 MB long, and the place of the cross-reference table moved along with it
  const big = Buffer.from(small.replace(/% x+\n/, `% ${'x'.repeat(pad)}\n`).replace(/startxref\n(\d+)/, (_, n) => `startxref\n${+n + pad - 250000}`), 'latin1');
  await ui.page.setInputFiles('#file', { name: 'annual.pdf', mimeType: 'application/pdf', buffer: big });
  await ui.page.waitForFunction(() => /annual\.pdf/.test(document.getElementById('toast').textContent) || !!document.querySelector('#chips .chip'), null, { timeout: 60000 });
  // (the words since COMPOSER part B: a PDF goes as its text from about 21 MB, and a scan without text cannot go)
  assert.equal(await toastNow(), 'annual.pdf is 25.0 MB. A PDF over about 21 MB is too large to send as it is, so it goes as the text read from it on this device; a scan without text cannot go.');
  await ui.page.locator('#chips .chip', { hasText: 'annual.pdf' }).waitFor({ timeout: 60000 });
  await ui.say('say: Summarise the annual report.');
  await ui.reply(/Summarise the annual report/, 180000);
  if (cdnDown.length) return t.skip('the PDF reader could not be fetched from its CDN: ' + cdnDown[0]);
  const blocks = lastBlocks(chats()[0]);
  assert.deepEqual(blocks.filter(b => b.type === 'document'), [], 'the PDF itself did not go');
  assert.match(blocks.map(b => b.text || '').join('\n'), /note="text read from the PDF on this device: the PDF itself was too large to send"[\s\S]*the pond budget is 900 euro/);
  assert.deepEqual(await steps(), ['Made smaller to send it in one request | annual.pdf sent as the text read from it']);
});

/* ================= checked on COMPOSER part B ================= */

// The cut of a long text falls where a line ends (or else a word), never inside a row or an address: half of one would
// go out unmasked under the privacy mask, which knows a value only whole, and a row cut in two reads as a wrong row.
test('a long text is cut where a line ends: no row goes in two halves, and the mask sees every address whole', async () => {
  await fresh({ mask: { on: true } }, 30e6);
  try {
    await textCap(50000);
    const line = i => `Row line ${String(i).padStart(7, '0')} of jan.peeters@example.com`;    // 43 characters and a line end
    const text = Array.from({ length: 3000 }, (_, i) => line(i)).join('\n');               // the cut at 30,000 falls in an address
    await attach('rows.txt', 'text/plain', Buffer.from(text));
    await ui.say('say: Read the rows.');
    await ui.reply(/Read the rows/);
    const r = chats().pop(), raw = JSON.stringify(r.body);
    assert.ok(!raw.includes('jan.peeter'), 'no part of an address goes unmasked: ' + raw.slice(raw.indexOf('jan.peeter') - 40, raw.indexOf('jan.peeter') + 20));
    const inner = fileBlock(r, 'rows.txt').text.replace(/^<file [^>]*>\n/, '').replace(/\n<\/file>$/, '');
    const m = /\n\n\[… ([\d,]+) characters left out here: the file is too long to send whole\.[^\]]*\]\n\n/.exec(inner);
    assert.ok(m, 'the line of what was left out');
    const kept = [...inner.slice(0, m.index).split('\n'), ...inner.slice(m.index + m[0].length).split('\n')];
    const masked = kept[0].slice(kept[0].indexOf(' of ') + 4);
    assert.ok(kept.every(l => /^Row line \d{7} of /.test(l) && l.endsWith(' of ' + masked)), 'every row whole: ' + kept.filter(l => !l.endsWith(' of ' + masked)).slice(0, 3));
    assert.ok(kept.length * 44 <= 50000 + 44 && kept.length * 44 > 48000, `about 50,000 characters of rows: ${kept.length} rows`);
    // the line counts the characters of the file left out (the mask makes an address shorter in what is sent)
    assert.equal(Number(m[1].replace(/,/g, '')), text.length - (kept.length * 44 - 2), 'it counts what was left out');
    assert.ok(kept[0].startsWith('Row line 0000000') && kept[kept.length - 1].startsWith('Row line 0002999'), 'its start and its end');
  } finally { await textCap(null); }
});

// A text a little longer than what one request carries goes whole: the line that would say what was left out costs
// more than the cut saves.
test('a text only a little longer than what a request carries goes whole', async () => {
  await fresh({}, 30e6);
  await textCap(null);
  const text = 'x'.repeat(399) + '\n' + lines('Near', 14000).slice(0, 400500 - 400);
  await ui.page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  await attach('near.txt', 'text/plain', Buffer.from(text));
  assert.doesNotMatch(await toastNow(), /near\.txt has/, 'no word of a part');
  await ui.say('say: Read it whole.');
  await ui.reply(/Read it whole/);
  const sent = fileBlock(chats()[0], 'near.txt').text;
  assert.ok(sent.includes(text.slice(-200)) && !sent.includes('left out here'), 'whole');
  assert.deepEqual(await steps(), [], 'nothing said of it');
});

// A scan has no text that this device can read: a PDF too large to go as it is then goes as nothing, and the model and
// the step say why (removing other files would not help). The note at attach says that a scan cannot go, and it comes
// for a PDF as large as Sleutel no longer sends as it is (base64 makes a PDF a third larger in the request).
test('a scanned PDF too large to send says that no text could be read from it', async t => {
  await fresh({}, 30e6);
  const pad = (buf, mb) => {
    const small = buf.toString('latin1'), size = Math.round(mb * 1024 * 1024);
    return Buffer.from(small.replace(/% x+\n/, `% ${'x'.repeat(size)}\n`).replace(/startxref\n(\d+)/, (_, n) => `startxref\n${+n + size - 250000}`), 'latin1');
  };
  // 22 MB: goes as its text, and says so
  await ui.page.setInputFiles('#file', { name: 'mid.pdf', mimeType: 'application/pdf', buffer: pad(pdf(['Some text.']), 22) });
  await ui.page.waitForFunction(() => /mid\.pdf/.test(document.getElementById('toast').textContent), null, { timeout: 60000 });
  assert.equal(await toastNow(), 'mid.pdf is 22.0 MB. A PDF over about 21 MB is too large to send as it is, so it goes as the text read from it on this device; a scan without text cannot go.');
  await ui.page.locator('#chips .chip', { hasText: 'mid.pdf' }).waitFor({ timeout: 60000 });
  await ui.page.click('#chips [aria-label="Remove mid.pdf"]');
  // 25 MB and no text at all
  await ui.page.setInputFiles('#file', { name: 'scan.pdf', mimeType: 'application/pdf', buffer: pad(pdf([]), 25) });
  await ui.page.locator('#chips .chip', { hasText: 'scan.pdf' }).waitFor({ timeout: 60000 });
  await ui.say('say: Summarise the scan.');
  await ui.reply(/Summarise the scan/, 180000);
  if (cdnDown.length) return t.skip('the PDF reader could not be fetched from its CDN: ' + cdnDown[0]);
  const text = lastBlocks(chats()[0]).map(b => b.text || '').join('\n');
  assert.match(text, /\[The PDF scan\.pdf \(26\.2 MB\) is left out: no text could be read from it on this device \(a scan, or pictures only\), and the PDF itself is too large to send\.\]/);
  assert.deepEqual(await steps(), ['Made smaller to send it in one request | scan.pdf left out: no text could be read from it']);
});

// A text over 20 MB is more than this browser reads whole: its start and its end go, as from any long text, and the
// model is told that only they were attached. Before, it went as a file the services cannot read: nothing of its text.
test('a text over 20 MB is attached as its start and its end', async () => {
  await fresh({}, 30e6);
  await textCap(null);
  const text = lines('Huge', 750000);                                                       // about 21.5 MB
  await attach('huge.log', 'text/plain', Buffer.from(text));
  assert.equal(await toastNow(), 'huge.log is 21.5 MB of text, more than this device reads whole. Its start and its end are attached, and the model gets those.');
  await ui.say('say: Read the log.');
  await ui.reply(/Read the log/, 120000);
  const sent = fileBlock(chats()[0], 'huge.log').text;
  assert.match(sent, /^<file name="huge\.log" note="only part of the file: it is too long to read whole on this device">\nHuge line 000000 of the file\./);
  assert.ok(sent.endsWith('Huge line 749999 of the file.\n</file>'), 'its end');
  assert.match(sent, /\n\n\[… about [\d.]+ MB left out here: the file is too long to read whole on this device\. Tell the user that only the start and the end of the file were sent\.\]\n\n/);
  assert.ok(sent.length <= 400000 + 400, 'no more than one request carries of a text: ' + sent.length);
  assert.ok(!/This is a binary file/.test(sent));
  assert.deepEqual(await steps(), [], 'it went as it was attached');
  // the Sleutel server keeps the whole file, as for any attached text: its size is that of the file and its line
  const size = await ui.page.waitForFunction(() => { const b = window.__sl.current().messages[0].content.find(x => x.fileName === 'huge.log'); return b && b.stored ? { size: b.stored.size, kind: b.stored.kind, how: b.stored.how || '' } : null; }, null, { timeout: 120000 }).then(h => h.jsonValue());
  assert.deepEqual(size, { size: Buffer.byteLength(`<file name="huge.log">\n${text}\n</file>`), kind: 'text', how: '' });
  // the next message fetches it from there, and sends its start and its end again
  await ui.say('say: Once more.');
  await ui.reply(/Once more/, 120000);
  const again = fileBlock(chats()[1], 'huge.log').text;
  assert.ok(again.includes('Huge line 000000 of the file.') && again.includes('Huge line 749999 of the file.') && again.length <= 400000 + 1500, 'its start and its end: ' + again.length);
});

// A chat with a PDF over 21 MB in it is over the size the server takes for a chat until the PDF went to the Sleutel
// server, which it does once the reply is there. Meanwhile it is not called too big to sync: it is not.
test('a chat with a large PDF on its way to the Sleutel server is not called too big to sync', async () => {
  await fresh({}, 30e6);
  await ui.page.evaluate(() => { const t = document.getElementById('toast'); window.__said = []; new MutationObserver(() => { const w = (t.querySelector('.toast-text') || t).textContent; if (w) window.__said.push(w); }).observe(t, { childList: true, characterData: true, subtree: true }); });
  const small = pdf(['A large report.']).toString('latin1'), pad = 25 * 1024 * 1024;
  const big = Buffer.from(small.replace(/% x+\n/, `% ${'x'.repeat(pad)}\n`).replace(/startxref\n(\d+)/, (_, n) => `startxref\n${+n + pad - 250000}`), 'latin1');
  await ui.page.setInputFiles('#file', { name: 'large.pdf', mimeType: 'application/pdf', buffer: big });
  await ui.page.locator('#chips .chip', { hasText: 'large.pdf' }).waitFor({ timeout: 60000 });
  await ui.say('say: About the large report.');
  await ui.reply(/About the large report/, 180000);
  // the file goes to the server, and the chat then syncs with its reference
  const done = await ui.page.waitForFunction(() => { const b = window.__sl.current().messages[0].content.find(x => x.fileName === 'large.pdf'); return !!(b && b.stored); }, null, { timeout: 120000 }).then(() => true, () => false);
  await new Promise(r => setTimeout(r, 4000));
  const said = await ui.page.evaluate(() => window.__said);
  assert.ok(!said.some(w => /stays only in this browser/.test(w)), 'not called too big: ' + said.join(' | '));
  assert.ok(done, 'the PDF went to the Sleutel server');
});
