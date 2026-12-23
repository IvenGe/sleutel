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
  assert.deepStrictEqual(ref, { type: 'text', fileName: 'photo.png', stored: { ...stored, namesRead: true },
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
  assert.ok(!shouldStore({ type: 'text', fileName: 'a.png', text: 'x', stored: { v: 1, chat: 'c', fid: 'F'.repeat(22), kind: 'image', size: big, part: MiB, key: 'k' } }, ON));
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
