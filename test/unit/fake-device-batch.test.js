'use strict';
// The pretend client of the browser tests (test/helpers/fake-device.js) answers screen jobs as the protocol says: a batch
// goes as clients/protocol/vectors/batch.json pins it, and its screenshots are real pictures of the size asked for.
//   node --test test/unit/fake-device-batch.test.js
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const { batchOf, png, screenResult } = require('../helpers/fake-device');

const VECTORS = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'clients', 'protocol', 'vectors', 'batch.json'), 'utf8'));

test('every case of vectors/batch.json: the steps the question names, and how each step went', () => {
  assert.ok(VECTORS.cases.length >= 8);
  for (const c of VECTORS.cases) assert.deepStrictEqual(batchOf(c.decisions, c.answer), c.out, c.name);
  // A step refused before the first that asks stops the batch before any question.
  assert.deepStrictEqual(batchOf([{ result: 'refuse', reason: 'own' }, { result: 'ask' }], 'once'), { question: [], steps: ['refused:own', 'not-done'] });
});

test('a screenshot is a real PNG of the size asked for; a screen job is answered in the shape of PROTOCOL.md', () => {
  const data = png(1456, 819), bytes = Buffer.from(data, 'base64');
  assert.strictEqual(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.deepStrictEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1456, 819], 'IHDR width and height');
  // The pixels unpack: a filter byte and three bytes per pixel, per row.
  const idat = bytes.subarray(41, 41 + bytes.readUInt32BE(33));
  assert.strictEqual(zlib.inflateSync(idat).length, 819 * (1 + 1456 * 3));
  assert.ok(data.length < 6e6, 'within what the server takes');
  const shot = screenResult({ act: { do: 'screenshot' } }, { decide: () => ({ result: 'ask' }), answer: 'once', size: [64, 36] });
  assert.deepStrictEqual({ ...shot, image: { ...shot.image, data: '…' } }, { status: 'done', decision: 'once', image: { type: 'image/png', data: '…', w: 64, h: 36 } });
  const job = { act: { do: 'batch', steps: [{ action: 'left_click', coordinate: [1, 2] }, { action: 'type', text: 'hi' }, { action: 'screenshot' }] } };
  // Allowed: every step done, the screenshot with its picture; the pointer where the test says.
  const all = screenResult(job, { decide: () => ({ result: 'ask' }), answer: 'once', size: [64, 36] });
  assert.deepStrictEqual([all.status, all.decision, all.steps.map(s => s.status), !!all.steps[2].image], ['done', 'once', ['done', 'done', 'done'], true]);
  // A No at the second step: the first ran, the second is denied, the rest is not posted (not done).
  const no = screenResult(job, { decide: (s, i) => (i === 0 ? { result: 'allow', via: 'standing' } : { result: 'ask' }), answer: 'no' });
  assert.deepStrictEqual([no.status, no.decision, no.steps], ['denied', null, [{ status: 'done' }, { status: 'denied' }]]);
  // A changed app: refused with its reason and the app now in front.
  const changed = screenResult(job, { decide: (s, i) => (i === 1 ? { result: 'refuse', reason: 'changed' } : { result: 'ask' }), answer: 'once', texts: { 1: 'Terminal' } });
  assert.deepStrictEqual([changed.status, changed.reason, changed.steps], ['refused', 'changed', [{ status: 'done' }, { status: 'refused', reason: 'changed', text: 'Terminal' }]]);
});
