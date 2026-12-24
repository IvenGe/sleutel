'use strict';
// How a message is read (web/app/core/message.js), checked without a browser: also a message from elsewhere whose content
// is no list of blocks, or holds blocks that are not objects, gives its text or '' and stops nothing.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'core', 'message.js')));

test('a message of Sleutel is read as before: its answer, its thinking and the text typed without its files', async () => {
  const { answerOf, reasoningOf, plainText } = await load();
  const m = { role: 'assistant', content: [{ type: 'text', text: '<think>first this</think>The answer' }, { type: 'text', text: ' goes on' }] };
  assert.strictEqual(answerOf(m), 'The answer goes on');
  assert.strictEqual(reasoningOf(m), 'first this');
  assert.strictEqual(reasoningOf({ ...m, reasoning: 'kept apart' }), 'kept apart');
  const q = { role: 'user', content: [{ type: 'text', fileName: 'notes.txt', text: '<file name="notes.txt">x</file>' }, { type: 'image', fileName: 'a.png', source: {} }, { type: 'text', text: 'Read this' }, { type: 'text', text: 'and this' }] };
  assert.strictEqual(plainText(q), 'Read this\nand this');
});

test('content that is no list counts as no blocks, and a block that is not an object is passed over', async () => {
  const { answerOf, reasoningOf, plainText } = await load();
  for (const m of [{ role: 'user', content: 'a string from another tool' }, { role: 'assistant' }, { role: 'user', content: null }, { role: 'user', content: { text: 'x' } }, null, undefined]) {
    assert.strictEqual(answerOf(m), '', JSON.stringify(m));
    assert.strictEqual(reasoningOf(m), '', JSON.stringify(m));
    assert.strictEqual(plainText(m), '', JSON.stringify(m));
  }
  const odd = { role: 'assistant', content: [null, 'a string', 5, [], { type: 'text', text: 'one' }, { type: 'text', text: 7 }, { type: 'text' }, { type: 'text', text: ' two' }] };
  assert.strictEqual(answerOf(odd), 'one two');
  assert.strictEqual(plainText(odd), 'one\n two');
});
