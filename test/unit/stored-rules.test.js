'use strict';
// The rules of the attachments Sleutel keeps on its server (web/app/core/stored-rules.js), checked without a browser:
// the part maths the server agrees with, the IV of each part, the sealing of a part with AES-GCM (WebCrypto, as Node
// has it too), the reference that stands in a chat for a file on the server, and which blocks go there.
//   node --test test/unit/stored-rules.test.js
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const APP = path.join(__dirname, '..', '..', 'web', 'app');
const load = () => import(pathToFileURL(path.join(APP, 'core', 'stored-rules.js')));
const KiB = 1024, MiB = 1024 * KiB;
const LIMITS = { maxFile: 256 * MiB, partMin: 65536, partMax: 8 * MiB, quota: 2048 * MiB, graceDays: 7, waitDays: 7, uploadHours: 24, parallel: 4 };
const ON = { account: true, private: false, locked: false, limits: LIMITS };
const b64 = n => Buffer.alloc(n, 7).toString('base64');
const image = n => ({ type: 'image', fileName: 'photo.png', upId: 'u1', source: { type: 'base64', media_type: 'image/png', data: b64(n) } });
const pdf = n => ({ type: 'document', fileName: 'paper.pdf', upId: 'u2', source: { type: 'base64', media_type: 'application/pdf', data: b64(n) } });
const text = n => ({ type: 'text', fileName: 'notes.txt', upId: 'u3', text: `<file name="notes.txt">\n${'x'.repeat(n)}\n</file>` });
const binary = () => ({ type: 'text', fileName: 'song.m4a', upId: 'u4', text: '<file name="song.m4a" type="audio/mp4" size="4.3 MB">[This is a binary file. Its contents cannot be shown to you; only its name, type and size are known.]</file>' });

test('the module needs no page: it imports nothing and touches no screen or storage', async () => {
  const src = fs.readFileSync(path.join(APP, 'core', 'stored-rules.js'), 'utf8');
  assert.doesNotMatch(src, /^\s*import\s/m);
  assert.doesNotMatch(src, /\b(document|window)\s*\.|\blocalStorage\b|\bfetch\(/);     // 'document' alone is the kind of a PDF block
  await load();
});

test('a file is cut into parts of part - 16 plain bytes, each sealed into exactly part bytes, as the server counts them', async () => {
  const { TAG, plainPart, partsOf, storedSize, storedRange, plainRange } = await load();
  assert.strictEqual(TAG, 16);
  const part = 8 * MiB, P = plainPart(part);
  assert.strictEqual(P, 8 * MiB - 16);
  assert.strictEqual(partsOf(1, part), 1);
  assert.strictEqual(partsOf(P, part), 1);
  assert.strictEqual(partsOf(P + 1, part), 2);
  assert.strictEqual(partsOf(3 * P, part), 3);
  assert.strictEqual(partsOf(3 * P + 1, part), 4);
  assert.strictEqual(storedSize(P, part), part);
  assert.strictEqual(storedSize(P + 1, part), part + 1 + 16);
  // The server cuts the stored size in parts of part bytes (api/lib/file-rules.js partsOf, want): it must find as many
  // parts, every one but the last exactly part bytes, and the last one the last plain part with its tag.
  for (const p of [65536, MiB, 8 * MiB]) {
    for (const size of [1, 15, 16, 17, p - 17, p - 16, p - 15, p, p + 1, 3 * (p - 16), 3 * (p - 16) + 1, 30e6, 20 * MiB + 3]) {
      const n = partsOf(size, p), total = storedSize(size, p);
      assert.strictEqual(Math.ceil(total / p), n, `size ${size} in parts of ${p}`);
      const lastPlain = plainRange(n - 1, size, p), lastStored = storedRange(n - 1, size, p);
      assert.strictEqual(lastStored[1], total - 1);
      assert.strictEqual(lastStored[1] - lastStored[0] + 1, lastPlain[1] - lastPlain[0] + 16);
      if (n > 1) assert.deepStrictEqual(storedRange(0, size, p), [0, p - 1]);
      assert.strictEqual(plainRange(n - 1, size, p)[1], size);
    }
  }
  // 10000 parts at most (the server refuses more): the smallest part holds 65520 plain bytes.
  assert.strictEqual(partsOf(10000 * (65536 - 16), 65536), 10000);
});

test('the part size: 8 MiB (or less when the server takes less), 1 MiB on a slow line, 64 KiB on a very slow one', async () => {
  const { partFor } = await load();
  assert.strictEqual(partFor(LIMITS), 8 * MiB);
  assert.strictEqual(partFor({ ...LIMITS, partMax: 2 * MiB }), 2 * MiB);
  assert.strictEqual(partFor(LIMITS, 50 * MiB), 8 * MiB);            // bytes per second: an 8 MiB part takes well under a minute
  assert.strictEqual(partFor(LIMITS, 100 * KiB), MiB);               // an 8 MiB part would take over a minute
  assert.strictEqual(partFor(LIMITS, 10 * KiB), 65536);              // a 1 MiB part would take over a minute
  assert.strictEqual(partFor({ ...LIMITS, partMax: 65536 }, 100 * KiB), 65536);
});

test('the IV of part n is 4 zero bytes and n as a 64-bit big-endian number', async () => {
  const { ivOf } = await load();
  assert.deepStrictEqual([...ivOf(0)], Array(12).fill(0));
  assert.deepStrictEqual([...ivOf(1)], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  assert.deepStrictEqual([...ivOf(258)], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2]);
  assert.deepStrictEqual([...ivOf(9999)], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x27, 0x0f]);
  assert.deepStrictEqual([...ivOf(2 ** 40 + 5)], [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 5]);
  assert.ok(ivOf(3) instanceof Uint8Array);
});

test('a part sealed with the key of its file opens with that key and its own number, and with nothing else', async () => {
  const { newKey, exportKey, importKey, sealPart, openPart, sha256Hex } = await load();
  const key = await newKey(), plain = new Uint8Array(100000).map((_, i) => (i * 31) & 255);
  const sealed = await sealPart(key, 3, plain);
  assert.strictEqual(sealed.length, plain.length + 16);
  assert.notDeepStrictEqual(Buffer.from(sealed.subarray(0, 64)), Buffer.from(plain.subarray(0, 64)));
  assert.deepStrictEqual(Buffer.from(await openPart(key, 3, sealed)), Buffer.from(plain));
  // The key goes into the chat as text, and comes back from it.
  const raw = await exportKey(key);
  assert.match(raw, /^[A-Za-z0-9_-]{43}$/);
  assert.deepStrictEqual(Buffer.from(await openPart(await importKey(raw), 3, sealed)), Buffer.from(plain));
  // Another number, another key, or one byte changed: GCM refuses it.
  await assert.rejects(openPart(key, 4, sealed));
  await assert.rejects(openPart(await newKey(), 3, sealed));
  const bad = sealed.slice(); bad[10] ^= 1;
  await assert.rejects(openPart(key, 3, bad));
  // What x-sha256 carries: lowercase hex of the bytes as they go.
  assert.strictEqual(await sha256Hex(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('base64 and base64url both ways, also for long byte arrays', async () => {
  const { bytesToB64, b64ToBytes, b64url, newFid } = await load();
  const bytes = new Uint8Array(300000).map((_, i) => (i * 7 + 3) & 255);
  assert.strictEqual(bytesToB64(bytes), Buffer.from(bytes).toString('base64'));
  assert.deepStrictEqual(Buffer.from(b64ToBytes(Buffer.from(bytes).toString('base64'))), Buffer.from(bytes));
  assert.strictEqual(b64url(new Uint8Array([251, 255, 191])), '-_-_');
  // A fid: 16 random bytes as base64url, 22 characters, as the server takes them (api/lib/file-rules.js FID).
  const a = newFid(), b = newFid();
  assert.match(a, /^[A-Za-z0-9_-]{22}$/);
  assert.notStrictEqual(a, b);
});

test('the reference to a file on the server is a text block whose text an older page takes for a file it does not have', async () => {
  const { referenceOf, isStored, STAND_IN, blockKind } = await load();
  // features/python.js STAND_IN, as it is written there: an older page lists such a file as missing instead of sending it.
  const py = fs.readFileSync(path.join(APP, 'features', 'python.js'), 'utf8').match(/const STAND_IN = \/(.*)\/;/)[1];
  assert.strictEqual(STAND_IN.source, py);
  const stored = { v: 1, chat: 'chat-0001', fid: 'F'.repeat(22), kind: 'image', media_type: 'image/png', size: 1048576, part: 8 * MiB, key: 'k'.repeat(43), sha: 'a'.repeat(64), thumb: 'data:image/jpeg;base64,AAAA' };
  const ref = referenceOf({ ...image(1048576), namesRead: true, namesUpTo: 2, localText: 'read' }, stored);
  // The mark of the privacy mask that the whole file was read for names goes into stored: today's mask sets namesRead
  // on a block when it read its text, which for a reference is only the line that stands in for the file.
  // The id the block was attached with goes along too (stored.up): the computer knows the file by it (storedSig).
  assert.deepStrictEqual(ref, { type: 'text', fileName: 'photo.png', stored: { ...stored, namesRead: true, up: 'u1' },
    text: '<file name="photo.png" type="image/png" size="1.0 MB">[This is a binary file. It is kept on the Sleutel server; reload the page to use it.]</file>' });
  assert.ok(!('namesRead' in referenceOf(image(10), stored).stored));
  assert.match(ref.text, new RegExp(py));
  assert.ok(isStored(ref));
  assert.strictEqual(blockKind(ref), 'image');
  assert.ok(!isStored(image(10)) && !isStored(null) && !isStored({ type: 'text', text: 'x', stored: { v: 2 } }));
  // A name with a quote or a > in it still gives a line an older page reads as a file.
  const odd = referenceOf({ ...binary(), fileName: 'a "b" > c.bin', fileRef: 'fkept' }, { ...stored, kind: 'binary', media_type: 'application/octet-stream', size: 300 * KiB });
  assert.match(odd.text, STAND_IN);
  assert.strictEqual(odd.fileRef, 'fkept');          // the bytes this page still holds for the computer stay reachable
  assert.strictEqual(odd.fileName, 'a "b" > c.bin');
  assert.ok(!odd.text.includes('"b"'));
});

test('the text of an office file keeps the note that it was taken from the file', async () => {
  const { referenceOf } = await load();
  const b = { type: 'text', fileName: 'plan.docx', upId: 'u9', text: '<file name="plan.docx" note="text extracted from the original file">\nhello\n</file>' };
  const ref = referenceOf(b, { v: 1, chat: 'chat-0001', fid: 'F'.repeat(22), kind: 'text', media_type: 'text/plain', size: 300000, part: MiB, key: 'k', sha: 's' });
  assert.strictEqual(ref.stored.how, 'text extracted from the original file');
});

test('which blocks go to the server: pictures, PDFs, texts and binary files over 256 KiB, with an account, outside a private chat, when the server keeps files', async () => {
  const { shouldStore, INLINE_MAX, kindOf } = await load();
  assert.strictEqual(INLINE_MAX, 256 * KiB);
  assert.strictEqual(kindOf(image(10)), 'image');
  assert.strictEqual(kindOf(pdf(10)), 'document');
  assert.strictEqual(kindOf(text(10)), 'text');
  assert.strictEqual(kindOf(binary()), 'binary');
  assert.strictEqual(kindOf({ type: 'text', text: 'typed' }), '');
  const big = INLINE_MAX + 1;
  assert.ok(shouldStore(image(big), ON));
  assert.ok(shouldStore(pdf(big), ON));
  assert.ok(shouldStore(text(big), ON));
  assert.ok(shouldStore(binary(), { ...ON, size: big }));
  // too small: stays inline
  assert.ok(!shouldStore(image(INLINE_MAX), ON));
  assert.ok(!shouldStore(text(INLINE_MAX - 40), ON));
  assert.ok(!shouldStore(binary(), { ...ON, size: INLINE_MAX }));
  assert.ok(!shouldStore(binary(), ON), 'a binary file whose bytes this page does not have');
  // a text measured in bytes: 100000 characters of three bytes each are 300000 bytes
  assert.ok(shouldStore({ ...text(0), text: '€'.repeat(100000) }, ON));
  // without an account, in a private chat, while locked, without the store: kept as today
  assert.ok(!shouldStore(image(big), { ...ON, account: false }));
  assert.ok(!shouldStore(image(big), { ...ON, private: true }));
  assert.ok(!shouldStore(image(big), { ...ON, locked: true }));
  assert.ok(!shouldStore(image(big), { ...ON, limits: null }));
  // larger than the server or the page take
  assert.ok(!shouldStore(binary(), { ...ON, size: 300 * MiB }));
  assert.ok(!shouldStore(binary(), { ...ON, limits: { ...LIMITS, maxFile: MiB }, size: 2 * MiB }));
  assert.ok(shouldStore(binary(), { ...ON, limits: { ...LIMITS, maxFile: 2 * MiB }, size: MiB }));
  // what is not an attachment of its own, or is on the server already
  assert.ok(!shouldStore({ ...text(big), web: true }, ON));
  assert.ok(!shouldStore({ ...text(big), dropped: true }, ON));
  assert.ok(!shouldStore({ type: 'text', text: 'x'.repeat(big) }, ON));
  assert.ok(!shouldStore({ type: 'text', fileName: 'a.png', text: 'x', stored: { v: 1, chat: 'chat-0001', fid: 'F'.repeat(22), kind: 'image', size: big, part: MiB, key: 'k' } }, ON));
  assert.ok(!shouldStore(null, ON));
});

test('a stored block weighs in a request what it will weigh when its bytes are back, without fetching them', async () => {
  const { sizeOfStored, referenceOf } = await load();
  const s = { v: 1, chat: 'c0001', fid: 'F'.repeat(22), part: MiB, key: 'k', sha: 's' };
  const pic = referenceOf(image(3), { ...s, kind: 'image', media_type: 'image/png', size: 3e6 });
  assert.ok(Math.abs(sizeOfStored(pic) - 4e6) < 300, 'a picture as base64');
  const txt = referenceOf(text(3), { ...s, kind: 'text', media_type: 'text/plain', size: 1e6 });
  assert.ok(sizeOfStored(txt) >= 1e6 && sizeOfStored(txt) < 1.1e6, 'a text about as long as its bytes');
  const bin = referenceOf(binary(), { ...s, kind: 'binary', media_type: 'audio/mp4', size: 30e6 });
  assert.ok(sizeOfStored(bin) < 1000, 'a binary file goes as its line, never as its bytes');
});

test('the line that stands in for a binary file is the one the page has always sent', async () => {
  const { binaryLine, sizeTxt } = await load();
  assert.strictEqual(binaryLine('song.m4a', 'audio/mp4', 4.5e6), binary().text);
  assert.strictEqual(sizeTxt(500), '1 kB');
  assert.strictEqual(sizeTxt(300 * KiB), '300 kB');
  assert.strictEqual(sizeTxt(30e6), '28.6 MB');
});

test('a block is swapped for its reference wherever the chat holds it, also in the versions of an answer', async () => {
  const { swapIn, findBlock } = await load();
  const pic = image(10), other = pdf(10), ref = { type: 'text', fileName: 'photo.png', text: 'ref', stored: {} };
  const q = { role: 'user', content: [pic, { type: 'text', text: 'look' }] };
  const chat = { id: 'c1', messages: [q, { role: 'assistant', content: [{ type: 'text', text: 'a' }], versions: [[{ role: 'assistant', content: [] }, { role: 'user', content: [pic, other] }]], vi: 0 }] };
  assert.strictEqual(findBlock(chat, 'u1'), pic);
  assert.strictEqual(findBlock(chat, 'nope'), null);
  assert.strictEqual(swapIn(chat, 'u1', ref), 2);
  assert.deepStrictEqual(chat.messages[0].content, [ref, { type: 'text', text: 'look' }]);
  assert.deepStrictEqual(chat.messages[1].versions[0][1].content, [ref, other]);
  assert.strictEqual(findBlock(chat, 'u1'), null);
  assert.strictEqual(swapIn(chat, 'u1', ref), 0);
});

/* ---- what part B of step 2 adds: the references of a chat, the copies of a branch or an import, the blocks back ---- */
const S1 = { v: 1, chat: 'chat-0001', fid: 'F'.repeat(22), part: MiB, key: 'k'.repeat(43), sha: 'a'.repeat(64) };

test('every reference of a chat is found, also in the versions of an answer, and can be swapped without touching the chat it came from', async () => {
  const { referenceOf, storedBlocks, mapStored } = await load();
  const pic = referenceOf(image(10), { ...S1, kind: 'image', media_type: 'image/png', size: 300000 });
  const doc = referenceOf(pdf(10), { ...S1, fid: 'G'.repeat(22), kind: 'document', media_type: 'application/pdf', size: 400000 });
  const chat = { id: 'chat-0001', messages: [{ role: 'user', content: [pic, { type: 'text', text: 'look' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'a' }], versions: [[{ role: 'assistant', content: [] }, { role: 'user', content: [doc, pic] }]], vi: 0 },
    { role: 'user', content: 'a message of an older page, as a string' }] };
  assert.deepStrictEqual(storedBlocks(chat), [pic, doc, pic]);
  assert.deepStrictEqual(storedBlocks({ id: 'x', messages: [{ role: 'user', content: [image(10)] }] }), []);
  const before = JSON.stringify(chat);
  const out = mapStored(chat, b => b === doc ? { type: 'text', text: 'the PDF as it was' } : b);
  assert.strictEqual(JSON.stringify(chat), before, 'the chat it came from is as it was');
  assert.notStrictEqual(out, chat);
  assert.strictEqual(out.messages[0], chat.messages[0], 'a message without a change is the very same');
  assert.strictEqual(out.messages[2], chat.messages[2]);
  assert.deepStrictEqual(out.messages[1].versions[0][1].content, [{ type: 'text', text: 'the PDF as it was' }, pic]);
  assert.deepStrictEqual(out.messages[1].versions[0][0], chat.messages[1].versions[0][0]);
  assert.strictEqual(mapStored(chat, b => b), chat, 'nothing swapped: the same chat');
});

test('a chat made from another one (a branch, an import) needs a copy of each file of another chat once, and none of its own', async () => {
  const { referenceOf, sourcesOf, keyOf } = await load();
  const a = referenceOf(image(10), { ...S1, kind: 'image', media_type: 'image/png', size: 300000 });
  const b = referenceOf(pdf(10), { ...S1, fid: 'G'.repeat(22), kind: 'document', media_type: 'application/pdf', size: 400000 });
  const own = referenceOf(text(10), { ...S1, chat: 'chat-0002', kind: 'text', media_type: 'text/plain', size: 300000 });
  const chat = { id: 'chat-0002', messages: [{ role: 'user', content: [a, own] }, { role: 'user', content: [b, a] }] };
  const need = sourcesOf(chat);
  assert.deepStrictEqual([...need.keys()], [keyOf(a.stored), keyOf(b.stored)]);
  assert.strictEqual(need.get(keyOf(a.stored)), a.stored);
  assert.strictEqual(keyOf(a.stored), 'chat-0001/' + 'F'.repeat(22));
  assert.strictEqual(sourcesOf({ id: 'chat-0001', messages: chat.messages.slice(1) }).size, 0, 'the files of the chat itself');
});

test('a file comes back as the block it was attached as, with the mark of the privacy mask', async () => {
  const { referenceOf, blockFrom, binaryLine } = await load();
  const bytes = new Uint8Array([1, 2, 3, 250, 251]), b64 = Buffer.from(bytes).toString('base64');
  const pic = referenceOf(image(10), { ...S1, kind: 'image', media_type: 'image/png', size: 5 });
  assert.deepStrictEqual(blockFrom(pic, bytes), { type: 'image', fileName: 'photo.png', source: { type: 'base64', media_type: 'image/png', data: b64 } });
  const doc = referenceOf({ ...pdf(10), namesRead: true }, { ...S1, kind: 'document', media_type: 'application/pdf', size: 5 });
  assert.deepStrictEqual(blockFrom(doc, bytes), { type: 'document', fileName: 'paper.pdf', source: { type: 'base64', media_type: 'application/pdf', data: b64 }, namesRead: true });
  // a text: its bytes are the whole text of the block as it was, with the line that names the file
  const whole = '<file name="notes.txt">\nhé ✓\n</file>', txt = referenceOf({ type: 'text', fileName: 'notes.txt', text: whole }, { ...S1, kind: 'text', media_type: 'text/plain', size: 30 });
  assert.deepStrictEqual(blockFrom(txt, new TextEncoder().encode(whole)), { type: 'text', fileName: 'notes.txt', text: whole });
  // a binary file comes back as its line, without its bytes, as it always was in a chat
  const bin = referenceOf({ ...binary(), fileRef: 'fkept' }, { ...S1, kind: 'binary', media_type: 'audio/mp4', size: 4.5e6 });
  assert.deepStrictEqual(blockFrom(bin), { type: 'text', fileName: 'song.m4a', text: binaryLine('song.m4a', 'audio/mp4', 4.5e6), fileRef: 'fkept' });
});

test('what a text file holds without the line that names it, and the name a file is saved under', async () => {
  const { fileBody, saveName, referenceOf, storedSig } = await load();
  assert.strictEqual(fileBody('<file name="a.txt">\nhello\nworld\n</file>'), 'hello\nworld');
  assert.strictEqual(fileBody('<file name="a.txt" note="text extracted from the original file">\nx\n</file>\n'), 'x');
  assert.strictEqual(fileBody('just text'), 'just text');
  const office = { type: 'text', fileName: 'plan.docx', text: '<file name="plan.docx" note="text extracted from the original file">\nhi\n</file>' };
  assert.strictEqual(saveName(office), 'plan.docx.txt', 'the text taken from an office file is a text file');
  assert.strictEqual(saveName(referenceOf(office, { ...S1, kind: 'text', media_type: 'text/plain', size: 300000 })), 'plan.docx.txt');
  assert.strictEqual(saveName(image(1)), 'photo.png');
  assert.strictEqual(saveName({ ...image(1), fileName: 'pictures/holiday.png' }), 'holiday.png');
  assert.strictEqual(saveName({ type: 'image' }), 'file');
  // The computer knows a file by its signature: for a stored file its name, its size and the start of its sha-256.
  assert.strictEqual(storedSig('a.bin', { size: 5, sha: '0123456789abcdef'.repeat(4) }), 'a.bin:5:0123456789abcdef');
});

/* ---- what the checks of step 2 found: ids from a chat, the small picture, the text of a PDF, the computer ---- */
test('a reference whose chat or file is not an id the store takes is no reference: its ids would go into the address of a call', async () => {
  const { isStored, CHAT_ID, FID } = await load();
  const ok = { type: 'text', fileName: 'photo.png', text: 'x', stored: { ...S1, kind: 'image', media_type: 'image/png', size: 5 } };
  assert.ok(isStored(ok));
  // An imported chat can hold any text there: a path the browser resolves ('..'), a query, a slash, an escape.
  for (const chat of ['../x', '../tasks?', 'abc', 'a'.repeat(65), 'chat 0001', 'chat%2F01', 'chat/0001', '', 42])
    assert.ok(!isStored({ ...ok, stored: { ...ok.stored, chat } }), `chat ${chat}`);
  for (const fid of ['a/b', 'F'.repeat(15), 'F'.repeat(65), '..%2F' + 'F'.repeat(20), 'F'.repeat(21) + '?', '../../spend', null])
    assert.ok(!isStored({ ...ok, stored: { ...ok.stored, fid } }), `fid ${fid}`);
  // The same ids as the server's (api/lib/ids.js isId, api/lib/file-rules.js FID).
  const ids = fs.readFileSync(path.join(APP, '..', '..', 'api', 'lib', 'ids.js'), 'utf8'), rules = fs.readFileSync(path.join(APP, '..', '..', 'api', 'lib', 'file-rules.js'), 'utf8');
  assert.ok(ids.includes(CHAT_ID.source), 'the chat ids of api/lib/ids.js');
  assert.ok(rules.includes(FID.source), 'the file ids of api/lib/file-rules.js');
});

test('a reference whose size or part the page never makes is no reference: fetching it would count parts without end', async () => {
  const { isStored, referenceOf, MAX_FILE, partsOf } = await load();
  const ok = { type: 'text', fileName: 'photo.png', text: 'x', stored: { ...S1, kind: 'image', media_type: 'image/png', size: 300 * KiB } };
  assert.ok(isStored(ok));
  // What the page makes itself: parts of 64 KiB up to 8 MiB, files of one byte up to the largest it reads.
  for (const [size, part] of [[1, 65536], [MAX_FILE, 65536], [MAX_FILE, 8 * MiB], [300 * KiB, MiB]])
    assert.ok(isStored({ ...ok, stored: { ...ok.stored, size, part } }), `size ${size} part ${part}`);
  assert.ok(partsOf(MAX_FILE, 65536) <= 10000, 'no file the page makes has more parts than the server takes');
  // An imported chat can hold any number there: a part of 17 bytes gives 150 million parts, one of 16 gives Infinity.
  for (const [size, part] of [[150e6, 17], [300 * KiB, 16], [300 * KiB, 1], [300 * KiB, 65535], [300 * KiB, 8 * MiB + 1],
    [-1, 65536], [0, 65536], [MAX_FILE + 1, 65536], [2 ** 53 - 1, 65536], [300 * KiB, 1.5], [300.5, 65536]])
    assert.ok(!isStored({ ...ok, stored: { ...ok.stored, size, part } }), `size ${size} part ${part}`);
  const made = referenceOf({ type: 'image', fileName: 'p.png', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
    { v: 1, chat: 'chat-0001', fid: 'F'.repeat(22), kind: 'image', media_type: 'image/png', size: 300 * KiB, part: 8 * MiB, key: 'k'.repeat(43), sha: 'a'.repeat(64) });
  assert.ok(isStored(made), 'a reference the page makes is still one');
});

test('the small picture of a reference is drawn only when it is a JPEG data URL of at most 16 KB, as the page makes it', async () => {
  const { thumbOf } = await load();
  const jpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  assert.strictEqual(thumbOf({ thumb: jpeg }), jpeg);
  // An address would make the browser fetch it as soon as the chat is shown (a picture that tells another site who looked).
  for (const thumb of ['http://127.0.0.1:9/pixel.gif?who=me', 'https://example.com/a.jpg', '//example.com/a.jpg', '/api/files/x', 'blob:https://example.com/1',
    'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/jpeg;base64,AAAA" onerror="x', 'data:image/jpeg;base64,' + 'A'.repeat(16384), 42, undefined])
    assert.strictEqual(thumbOf({ thumb }), '', String(thumb).slice(0, 40));
  assert.strictEqual(thumbOf(null), '');
  assert.strictEqual(thumbOf({}), '');
});

test('the reference keeps the text of a PDF read on this device, and the id the block was attached with', async () => {
  const { referenceOf, INLINE_MAX, storedSig } = await load();
  const doc = referenceOf({ ...pdf(10), localText: '--- page 1 ---\nThe budget is 400 euro.' }, { ...S1, kind: 'document', media_type: 'application/pdf', size: 400000 });
  // The privacy mask read it here (features/mask.js pdfText): after a reload it need not be fetched and read again.
  assert.strictEqual(doc.localText, '--- page 1 ---\nThe budget is 400 euro.');
  assert.strictEqual(doc.stored.up, 'u2');
  // A text that is itself large stays out, as a large file does; a picture has no text to keep.
  assert.ok(!('localText' in referenceOf({ ...pdf(10), localText: 'x'.repeat(INLINE_MAX + 1) }, { ...S1, kind: 'document', media_type: 'application/pdf', size: 400000 })));
  assert.ok(!('localText' in referenceOf({ ...image(10), localText: 'read' }, { ...S1, kind: 'image', media_type: 'image/png', size: 300000 })));
  assert.ok(!('up' in referenceOf({ type: 'text', fileName: 'a.txt', text: 'x' }, { ...S1, kind: 'text', media_type: 'text/plain', size: 300000 }).stored));
  // The computer knows a file that went there while it was still in the chat by that id (features/python.js sigOf), so
  // that the same file does not go there again once the chat holds its reference.
  assert.strictEqual(storedSig('paper.pdf', doc.stored), 'paper.pdf:up:u2');
  assert.strictEqual(storedSig('a.bin', { size: 5, sha: '0123456789abcdef'.repeat(4) }), 'a.bin:5:0123456789abcdef');
});

/* ---- step 3: what goes from the server when a chat or a block goes ---- */
test('the files of a chat a person deleted go once the server no longer keeps that chat; a chat that is back keeps them', async () => {
  const { afterDelete } = await load();
  const f = (chat, state, fid = 'F'.repeat(22)) => ({ chat, fid, state });
  const files = [f('chat-aaaa', 'deleted'), f('chat-cccc', 'live'), f('chat-dddd', 'waiting'), f('chat-bbbb', 'live'), f('chat-ffff', 'trash'), f('chat-gggg', 'proposal'),
    f('chat-hhhh', 'deleted'), f('chat-hhhh', 'live', 'G'.repeat(22))];
  const gone = ['chat-aaaa', 'chat-bbbb', 'chat-cccc', 'chat-dddd', 'chat-eeee', 'chat-ffff', 'chat-gggg', 'chat-hhhh'];
  assert.deepStrictEqual(afterDelete(gone, new Set(['chat-bbbb']), files), {
    // The server has the delete: deleted, or never had the chat (waiting); in the trash or held as a proposal it is
    // deleted here all the same, and DELETE /api/files/<chat> takes the files whatever the chat's state.
    remove: ['chat-aaaa', 'chat-dddd', 'chat-ffff', 'chat-gggg'],
    // The server still keeps the chat: the delete has not reached it yet. A chat with a file of each kind is still kept.
    wait: ['chat-cccc', 'chat-hhhh'],
  });
  // chat-bbbb is back among the chats of this page (another device put it again): it leaves the list and keeps its
  // files. chat-eeee has no files on the server: nothing to do, it leaves the list.
  assert.deepStrictEqual(afterDelete(['chat-aaaa', 'chat-aaaa', '../x', 7, null], new Set(), files), { remove: ['chat-aaaa'], wait: [] }, 'each id once, only ids');
  assert.deepStrictEqual(afterDelete(undefined, new Set(), files), { remove: [], wait: [] });
  assert.deepStrictEqual(afterDelete(['chat-aaaa'], new Set(), [{ chat: 'chat-aaaa', fid: 'F'.repeat(22) }]), { remove: [], wait: ['chat-aaaa'] }, 'a file without a state the page knows: wait');
});

test('a file goes when no block of its chat refers to it any more, in its messages and in the versions of its answers', async () => {
  const { referenceOf, unusedOf, keyOf } = await load();
  const s = (fid, chat = 'chat-0001') => ({ ...S1, chat, fid, kind: 'image', media_type: 'image/png', size: 300000 });
  const a = referenceOf(image(10), s('A'.repeat(22))), b = referenceOf(image(10), s('B'.repeat(22))), c = referenceOf(image(10), s('C'.repeat(22)));
  const other = referenceOf(image(10), s('D'.repeat(22), 'chat-0002'));
  // a is still in a version of the question, b in the next message; c went from everywhere.
  const chat = { id: 'chat-0001', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }], vi: 1, versions: [[{ role: 'user', content: [a] }], [{ role: 'user', content: [{ type: 'text', text: 'q' }] }]] },
    { role: 'user', content: [b] }] };
  assert.deepStrictEqual(unusedOf(chat, [a.stored, b.stored, c.stored]).map(keyOf), [keyOf(c.stored)]);
  assert.deepStrictEqual(unusedOf(chat, [c.stored, c.stored]).map(keyOf), [keyOf(c.stored)], 'each file once');
  // A reference to a file of another chat (a branch whose copy failed) belongs to that chat: it never goes from here.
  assert.deepStrictEqual(unusedOf(chat, [other.stored]), []);
  // What is no reference (an id the store does not take, an object without a key) is never asked about.
  assert.deepStrictEqual(unusedOf(chat, [{ ...c.stored, fid: '../../x' }, { chat: 'chat-0001' }, null, undefined]), []);
  assert.deepStrictEqual(unusedOf({ id: 'chat-0001', messages: [{ role: 'user', content: 'a string' }] }, [a.stored]).map(keyOf), [keyOf(a.stored)]);
});

/* ---- step 3: what moves to the server, an upload kept on its block, and what the server keeps ---- */
test('what moves to the server: every picture, PDF and text over 256 KiB still in the chat, in its messages and the versions of its answers, each once', async () => {
  const { movable, INLINE_MAX } = await load();
  const big = image(INLINE_MAX + 3), small = image(1000), doc = pdf(INLINE_MAX + 3), txt = text(INLINE_MAX + 10), bin = binary();
  const web = { ...image(INLINE_MAX + 3), web: true }, dropped = { type: 'text', fileName: 'gone.png', dropped: true, text: '[Attachment "gone.png" was not kept in storage]' };
  const ref = { type: 'text', fileName: 'x.png', text: 'line', stored: { ...S1, kind: 'image', media_type: 'image/png', size: 300000 } };
  const inVersion = image(INLINE_MAX + 5);
  const chat = { id: 'chat-0001', messages: [{ role: 'user', content: [big, small, doc, big] }, { role: 'assistant', content: [{ type: 'text', text: 'ok' }] },
    { role: 'user', content: [txt, bin, web, dropped, ref], vi: 0, versions: [[{ role: 'user', content: [inVersion] }]] }] };
  assert.deepStrictEqual(movable(chat), [big, doc, txt, inVersion]);
  assert.deepStrictEqual(movable({ id: 'chat-0002', messages: [{ role: 'user', content: 'a string' }] }), []);
});

test('an upload kept on its block is used only when it is of that chat and every part of it is one the page makes', async () => {
  const { isUpload } = await load();
  const u = { v: 1, chat: 'chat-0001', fid: 'F'.repeat(22), size: 300000, part: MiB, key: 'k'.repeat(43), sha: 'a'.repeat(64) };
  assert.strictEqual(isUpload(u, 'chat-0001'), true);
  // Of another chat (a branch copied the block while its file was going up), or with anything the page never makes.
  assert.strictEqual(isUpload(u, 'chat-0002'), false);
  for (const bad of [{ fid: '../x' }, { chat: '../x' }, { size: 0 }, { size: 1.5 }, { part: 17 }, { key: 'short' }, { key: 7 }, { sha: 'nohex' }])
    assert.strictEqual(isUpload({ ...u, ...bad }, bad.chat || 'chat-0001'), false, JSON.stringify(bad));
  assert.strictEqual(isUpload(null, 'chat-0001'), false);
  assert.strictEqual(isUpload('text', 'chat-0001'), false);
});

test('a file whose bytes are on the server already for this chat is found by its sha, so that it is not put there twice', async () => {
  const { sameFile } = await load();
  const s = { ...S1, kind: 'image', media_type: 'image/png', size: 300000, sha: 'b'.repeat(64), thumb: 'data:image/jpeg;base64,AAAA' };
  const chat = { id: 'chat-0001', messages: [{ role: 'user', content: [{ type: 'text', fileName: 'a.png', text: 'line', stored: s }] },
    { role: 'user', content: [{ type: 'text', fileName: 'c.png', text: 'line', stored: { ...s, chat: 'chat-0009', fid: 'G'.repeat(22), sha: 'c'.repeat(64) } }] }] };
  assert.deepStrictEqual(sameFile(chat, 'b'.repeat(64), 'image'), s);
  assert.strictEqual(sameFile(chat, 'b'.repeat(64), 'text'), null, 'the same bytes as another kind of block');
  assert.strictEqual(sameFile(chat, 'c'.repeat(64), 'image'), null, 'a file of another chat is not this chat\'s own');
  assert.strictEqual(sameFile(chat, 'd'.repeat(64), 'image'), null);
});

test('an export holds no upload under way: what goes on its blocks is taken off, the chat it came from keeps it', async () => {
  const { withoutUploads } = await load();
  const u = { v: 1, chat: 'chat-0001', fid: 'F'.repeat(22), size: 300000, part: MiB, key: 'k'.repeat(43), sha: 'a'.repeat(64) };
  const b = { ...image(10), upload: u }, v = { ...pdf(10), upload: u };
  const chat = { id: 'chat-0001', messages: [{ role: 'user', content: [b, { type: 'text', text: 'q' }], vi: 0, versions: [[{ role: 'user', content: [v] }]] }] };
  const out = withoutUploads(chat);
  assert.ok(!JSON.stringify(out).includes('"upload"'));
  assert.ok(!JSON.stringify(out).includes('k'.repeat(43)));
  assert.strictEqual(chat.messages[0].content[0].upload, u, 'the chat itself is not changed');
  assert.strictEqual(chat.messages[0].versions[0][0].content[0].upload, u);
  const plain = { id: 'chat-0002', messages: [{ role: 'user', content: [{ type: 'text', text: 'q' }] }] };
  assert.strictEqual(withoutUploads(plain), plain, 'a chat without one is given as it is');
});

test('what the server keeps, by chat: the largest first, with the number of files, what is still going up, and when the first finished one goes', async () => {
  const { filesByChat } = await load();
  const f = (chat, fid, size, extra = {}) => ({ chat, fid: fid.repeat(22), size, part: MiB, parts: 1, made: 1, at: 1, done: 5, state: 'live', due: null, ...extra });
  const list = [f('chat-aaaa', 'A', 100), f('chat-bbbb', 'B', 5000, { state: 'deleted', due: 900 }), f('chat-bbbb', 'C', 10, { state: 'deleted', due: 800 }),
    f('chat-aaaa', 'D', 300, { done: 0, have: 0, due: 700 }), f('chat-cccc', 'E', 1000), { chat: '../x', fid: 'F'.repeat(22), size: 9e9 }, null];
  assert.deepStrictEqual(filesByChat(list), [
    { chat: 'chat-bbbb', size: 5010, count: 2, uploading: 0, due: 800, state: 'deleted', fids: ['B'.repeat(22), 'C'.repeat(22)] },
    { chat: 'chat-cccc', size: 1000, count: 1, uploading: 0, due: null, state: 'live', fids: ['E'.repeat(22)] },
    { chat: 'chat-aaaa', size: 400, count: 2, uploading: 1, due: null, state: 'live', fids: ['A'.repeat(22), 'D'.repeat(22)] },
  ]);
  assert.deepStrictEqual(filesByChat(undefined), []);
});

test('files no chat uses: finished, made more than a day ago, of a chat here that refers to them nowhere and changed here after they were last sent; never of a chat the server deleted', async () => {
  const { unusedFiles } = await load();
  const NOW = 10 * 86400e3, OLD = NOW - 2 * 86400e3, NEW = NOW - 3600e3;
  const f = (chat, fid, extra = {}) => ({ chat, fid: fid.repeat(22), size: 1000, part: MiB, parts: 1, made: OLD, at: OLD, done: OLD, state: 'live', due: null, ...extra });
  const ref = (chat, fid, refChat = chat) => ({ type: 'text', fileName: 'x.png', text: 'line', stored: { ...S1, chat: refChat, fid: fid.repeat(22), kind: 'image', media_type: 'image/png', size: 1000 } });
  const up = (chat, fid) => ({ ...image(10), upload: { v: 1, chat, fid: fid.repeat(22), size: 300000, part: MiB, key: 'k'.repeat(43), sha: 'a'.repeat(64) } });
  const chats = [
    { id: 'chat-aaaa', updatedAt: NOW - 86400e3, messages: [{ role: 'user', content: [ref('chat-aaaa', 'A')], vi: 0, versions: [[{ role: 'user', content: [ref('chat-aaaa', 'B')] }]] }, { role: 'user', content: [up('chat-aaaa', 'U')] }] },
    { id: 'chat-bbbb', messages: [{ role: 'user', content: [ref('chat-bbbb', 'Q', 'chat-cccc')] }] },
    // Its last change here came before the file was last sent: a copy of it on another device (a phone put away right
    // after its reply) may refer to the file and not have sent that yet. Within the hour counts as before (the clocks).
    { id: 'chat-hhhh', updatedAt: OLD + 3000e3, messages: [] },
    { id: 'chat-iiii', messages: [] },
  ];
  const files = [
    f('chat-aaaa', 'A'), f('chat-aaaa', 'B'), f('chat-aaaa', 'U'),                     // used: a message, a version, an upload under way
    f('chat-aaaa', 'C'),                                                                // used by no block of its chat
    f('chat-aaaa', 'Y', { made: NEW }),                                                 // made less than a day ago
    f('chat-aaaa', 'Z', { done: 0 }),                                                   // not finished
    f('chat-cccc', 'Q', { state: 'deleted', due: NOW + 1 }),                            // another chat refers to it (a branch whose copy failed)
    // Of a chat the server deleted: another device may have sent a picture in it before the delete reached it, and bring
    // the chat back with that picture (it changed the chat, so the delete does not apply there). The server's rules decide.
    f('chat-cccc', 'R', { state: 'deleted', due: NOW + 1 }),
    f('chat-dddd', 'S', { state: 'waiting' }),                                          // of a chat the server does not know, and this device neither: it cannot tell
    f('chat-eeee', 'T', { state: 'live' }),                                             // of a chat the server has and this device does not: it cannot tell
    f('chat-ffff', 'V', { state: 'trash' }), f('chat-gggg', 'W', { state: 'proposal' }), // of chats that can come back
    f('chat-hhhh', 'X'),                                                                // sent after the last change of its chat here
    f('chat-iiii', 'J'),                                                                // of a chat here that says nothing of when it changed
  ];
  // A chat the server does not know, and this device neither, is one still being made elsewhere: the server's own rule
  // (7 days after the file was last sent) decides.
  assert.deepStrictEqual(unusedFiles(files, chats, NOW).map(x => x.chat + '/' + x.fid[0]), ['chat-aaaa/C']);
  // Once the chat changed here an hour after the file was last sent, that copy is newer than any that could use the file.
  chats[2].updatedAt = OLD + 3700e3;
  assert.deepStrictEqual(unusedFiles(files, chats, NOW).map(x => x.chat + '/' + x.fid[0]), ['chat-aaaa/C', 'chat-hhhh/X']);
  assert.deepStrictEqual(unusedFiles(undefined, chats, NOW), []);
  assert.deepStrictEqual(unusedFiles([{ chat: '../x', fid: 'F'.repeat(22), done: 1, made: 0, state: 'waiting' }], [], NOW), [], 'only ids');
});

test('another device moving the same chat: an upload in it, of any size or part, sent in the last ten minutes, that no block here refers to and this page did not make; the device that began first goes on', async () => {
  const { rivalOf } = await load();
  const T = 100 * 60e3, P = MiB;
  const f = (fid, extra = {}) => ({ chat: 'chat-aaaa', fid: fid.repeat(22), size: 1000016, part: P, parts: 1, made: T, at: T, done: 0, state: 'live', due: null, ...extra });
  const mine = f('M', { made: T + 5, at: T + 5 });
  const chat = { id: 'chat-aaaa', messages: [{ role: 'user', content: [
    { type: 'text', fileName: 'a.png', text: 'line', stored: { ...S1, chat: 'chat-aaaa', fid: 'R'.repeat(22), kind: 'image', media_type: 'image/png', size: 1000000 } },
    { ...image(10), upload: { v: 1, chat: 'chat-aaaa', fid: 'U'.repeat(22), size: 1000000, part: P, key: 'k'.repeat(43), sha: 'a'.repeat(64) } }] }] };
  const fid = 'M'.repeat(22), none = new Set();
  // Made before this one, of the same size and part, referred to nowhere: another device's upload of the same picture.
  assert.equal(rivalOf([mine, f('A')], fid, chat, none).fid, 'A'.repeat(22));
  assert.equal(rivalOf([mine, f('A', { done: T + 1 })], fid, chat, none).fid, 'A'.repeat(22), 'also one it just finished');
  // The first one made goes on; at the same time, the smaller fid.
  assert.equal(rivalOf([mine, f('Z', { made: T + 9 })], fid, chat, none), null, 'one made after this one gives way to this one');
  assert.equal(rivalOf([f('A', { made: T + 5 }), mine], fid, chat, none).fid, 'A'.repeat(22));
  assert.equal(rivalOf([mine, f('Z', { made: T + 5 })], fid, chat, none), null);
  assert.equal(rivalOf([mine, f('B'), f('A', { made: T + 1 })], fid, chat, none).fid, 'B'.repeat(22), 'the first of them');
  // Of another size or part too: another picture of the chat, or the same one cut in parts of another size (each page
  // cuts by the speed it measured). Two devices that each moved other pictures of one chat would undo one another's swaps.
  assert.equal(rivalOf([mine, f('A', { size: 999 })], fid, chat, none).fid, 'A'.repeat(22));
  assert.equal(rivalOf([mine, f('A', { part: 2 * P })], fid, chat, none).fid, 'A'.repeat(22));
  // This page began on the chat first: an upload of it made before the other one, also one a block here refers to now
  // (its swap is done), keeps it going on with the chat; the other device gives way.
  assert.equal(rivalOf([mine, f('A'), f('E', { made: T - 1, at: T + 1, done: T + 2 })], fid, chat, new Set(['chat-aaaa/' + 'E'.repeat(22)])), null);
  assert.equal(rivalOf([mine, f('A'), f('R', { made: T - 1 })], fid, chat, new Set(['chat-aaaa/' + 'R'.repeat(22)])), null);
  // ... but not one of its own last sent more than ten minutes before.
  assert.equal(rivalOf([mine, f('A'), f('E', { made: T - 20 * 60e3, at: T - 15 * 60e3 })], fid, chat, new Set(['chat-aaaa/' + 'E'.repeat(22)])).fid, 'A'.repeat(22));
  // Not one last sent more than ten minutes before, one a block here refers to (a reference, an upload kept on a block),
  // one this page made, nor one of another chat.
  assert.equal(rivalOf([mine, f('A', { made: T - 11 * 60e3, at: T - 11 * 60e3 + 4 })], fid, chat, none), null);
  assert.equal(rivalOf([mine, f('A', { made: T - 11 * 60e3, at: T - 60e3 })], fid, chat, none).fid, 'A'.repeat(22), 'still being sent');
  assert.equal(rivalOf([mine, f('R'), f('U')], fid, chat, none), null);
  assert.equal(rivalOf([mine, f('A')], fid, chat, new Set(['chat-aaaa/' + 'A'.repeat(22)])), null);
  assert.equal(rivalOf([mine, f('A', { chat: 'chat-bbbb' })], fid, chat, none), null);
  // Nothing to say when the server does not list this one.
  assert.equal(rivalOf([f('A')], fid, chat, none), null);
  assert.equal(rivalOf(undefined, fid, chat, none), null);
});

test('a text pasted into the message box stays in its question, whatever its size; the same text attached as a file goes to the server', async () => {
  const { shouldStore } = await load();
  const big = { ...text(300000), fileName: 'Pasted text.txt', text: `<file name="Pasted text.txt">\n${'x'.repeat(300000)}\n</file>` };
  assert.ok(shouldStore(big, ON), 'an attached text of 300,000 characters goes to the server');
  assert.ok(!shouldStore({ ...big, pasted: true }, ON), 'a pasted one stays in the chat');
  assert.ok(shouldStore({ ...big, pasted: false }, ON), 'a file attached under the name of a paste is a file');
});
