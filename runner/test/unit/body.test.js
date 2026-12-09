'use strict';
// A request body as JSON (lib/body.js): the files of a command are decoded where they are, in the bytes of the body,
// and everything else is what JSON.parse makes of it.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { parseBody, decode, LONG } = require('../../lib/body');

const bodyOf = obj => Buffer.from(JSON.stringify(obj));

test('base64 is decoded where it is, to the same bytes as Buffer.from gives, with or without its = at the end', () => {
  for (let n = 0; n < 300; n++) {
    const bytes = crypto.randomBytes(n), text = bytes.toString('base64');
    for (const t of [text, text.replace(/=+$/, '')]) {
      const raw = Buffer.from('xx' + t + 'yy'), got = decode(raw, 2, 2 + t.length);
      assert.deepEqual(got, Buffer.from(t, 'base64'), `${n} bytes: ${t}`);
      assert.equal(got.buffer, raw.buffer, 'in the bytes it was given, no copy');
      assert.equal(raw.subarray(2 + t.length).toString(), 'yy', 'and nothing after it is touched');
    }
  }
});

test('a long base64 text under "b64" comes out as the bytes it stands for, taken from the body itself', () => {
  const file = crypto.randomBytes(200000), raw = bodyOf({ owner: 'aaaaaaaa1111', command: 'ls', files: [{ name: 'a.bin', b64: file.toString('base64') }, { name: 'b.txt', b64: 'aGk=' }] });
  const b = parseBody(raw);
  assert.ok(Buffer.isBuffer(b.files[0].b64));
  assert.deepEqual(b.files[0].b64, file);
  assert.equal(b.files[0].b64.buffer, raw.buffer, 'no copy of it was made');
  assert.deepEqual({ ...b, files: [{ ...b.files[0], b64: 'bytes' }, b.files[1]] }, { owner: 'aaaaaaaa1111', command: 'ls', files: [{ name: 'a.bin', b64: 'bytes' }, { name: 'b.txt', b64: 'aGk=' }] }, 'a short one stays text');
});

test('everything that is not a long plain base64 text under "b64" is what JSON.parse makes of it', () => {
  const long = crypto.randomBytes(LONG).toString('base64');
  const cases = [
    { b64: long + '!' },                                                  // not base64 throughout
    { b64: long.replace(/=*$/, '') + '===' },                             // more = at the end than base64 has
    { b64: long.slice(0, 100) + '\n' + long.slice(100) },                 // an escape in it
    { other: long, name: 'b64', list: ['b64', long] },                    // not under the key b64
    { command: `echo "b64":"${long}"` },                                  // the key and the text inside a string
    { command: 'ends in a backslash \\', note: '\\"b64\\":\\"' + long },
    { b64: 42 }, { b64: null }, { b64: [long] },
  ];
  for (const c of cases) assert.deepEqual(parseBody(bodyOf(c)), c, JSON.stringify(c).slice(0, 60));
  assert.deepEqual(parseBody(Buffer.from('')), {}, 'an empty body is an empty object');
  for (const bad of ['{not json', `{"b64":"${long}`, `{"b64":"${long}"`, `{"b64":"${long}",}`]) assert.throws(() => parseBody(Buffer.from(bad)), SyntaxError, bad.slice(0, 20));
});

test('a backslash in front of a quote is counted: an even number ends the string, an odd number does not', () => {
  const file = crypto.randomBytes(LONG), b64 = file.toString('base64');
  const b = parseBody(Buffer.from(`{"a":"x\\\\","b64":"${b64}","c":"y\\"z"}`));
  assert.deepEqual([b.a, b.b64, b.c], ['x\\', file, 'y"z']);
});

test('a value that looks like the mark for a decoded text stays what it was', () => {
  const long = crypto.randomBytes(LONG).toString('base64'), body = { files: [{ b64: long }, { b64: '\u0000abc:0' }, { b64: '\u0000' }] };
  const b = parseBody(bodyOf(body));
  assert.deepEqual([Buffer.isBuffer(b.files[0].b64), b.files[1].b64, b.files[2].b64], [true, '\u0000abc:0', '\u0000']);
});
