'use strict';
// Sealing with a passphrase (web/app/core/seal.js), checked without a browser: Node has the same WebCrypto.
//   node --test test/unit/seal.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const sealing = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'core', 'seal.js')).href);
const SALT = 'c2FsdHNhbHRzYWx0c2FsdA==', OTHER_SALT = 'b3RoZXJzYWx0b3RoZXJzYQ==';
const things = [{ ok: true }, { chats: [{ id: 'aaaa1', title: 'héllo 😀', messages: [] }], keys: { openai: 'sk-secret' } }, [], [1, 'two', null], 'text', 0, null];

test('what is sealed with a passphrase comes back the same with that passphrase', async () => {
  const s = await sealing(), key = await s.deriveKey('correct horse', SALT), again = await s.deriveKey('correct horse', SALT);
  for (const thing of things) {
    const blob = await s.seal(thing, key);
    assert.deepStrictEqual(Object.keys(blob), ['iv', 'data'], 'a sealed thing is its iv and its data, both as text');
    assert.deepStrictEqual(await s.unseal(blob, key), thing);
    assert.deepStrictEqual(await s.unseal(JSON.parse(JSON.stringify(blob)), again), thing, 'also after it was stored, with the key made again');
  }
});

test('another passphrase or another salt does not open it, and neither does a blob that was changed', async () => {
  const s = await sealing(), key = await s.deriveKey('correct horse', SALT), blob = await s.seal({ keys: { openai: 'sk-secret' } }, key);
  await assert.rejects(async () => s.unseal(blob, await s.deriveKey('wrong horse', SALT)));
  await assert.rejects(async () => s.unseal(blob, await s.deriveKey('correct horse', OTHER_SALT)));
  const bytes = s.unb64(blob.data); bytes[0] ^= 1;
  await assert.rejects(() => s.unseal({ iv: blob.iv, data: s.b64(bytes) }, key));
  await assert.rejects(() => s.unseal({ iv: s.b64(new Uint8Array(12)), data: blob.data }, key));
});

test('the same thing sealed twice does not look the same, and never shows what is inside', async () => {
  const s = await sealing(), key = await s.deriveKey('correct horse', SALT), thing = { keys: { openai: 'sk-secret' } };
  const one = await s.seal(thing, key), two = await s.seal(thing, key);
  assert.notStrictEqual(one.iv, two.iv); assert.notStrictEqual(one.data, two.data);
  assert.strictEqual(s.unb64(one.iv).length, 12);
  assert.ok(!JSON.stringify(one).includes('sk-secret') && !Buffer.from(s.unb64(one.data)).toString('latin1').includes('sk-secret'));
});

test('bytes written as text come back as the same bytes', async () => {
  const s = await sealing(), bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  assert.strictEqual(s.b64(bytes), Buffer.from(bytes).toString('base64'));
  assert.deepStrictEqual([...s.unb64(s.b64(bytes))], [...bytes]);
  assert.strictEqual(s.b64(bytes.buffer), s.b64(bytes), 'a buffer is taken as its bytes');
  assert.deepStrictEqual([...s.unb64('')], []);
});
