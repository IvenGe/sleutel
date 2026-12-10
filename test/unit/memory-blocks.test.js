'use strict';
// The blocks a reply ends with to change what Sleutel remembers (endBlocks in web/app/files/fences.js, read by
// features/memory.js), checked without a browser: only blocks at the very end count, never one further up, and a long
// one is marked so.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'files', 'fences.js')));
const KINDS = ['memory', 'forget'];

test('a reply that ends with a memory block gives its lines, and the text without it', async () => {
  const { endBlocks } = await load();
  assert.deepStrictEqual(endBlocks('Noted, you live in Ghent.\n\n```memory\n- The user lives in Ghent\n```', KINDS),
    { text: 'Noted, you live in Ghent.', blocks: [{ kind: 'memory', lines: ['- The user lives in Ghent'] }] });
  assert.deepStrictEqual(endBlocks('Done.\n```memory\n- one\n\n- two\n```\n\n\n', KINDS),
    { text: 'Done.', blocks: [{ kind: 'memory', lines: ['- one', '- two'] }] }, 'empty lines in and after the block do not count');
  assert.deepStrictEqual(endBlocks('Done.\r\n\r\n~~~memory\r\n- with other line ends\r\n~~~\r\n', KINDS),
    { text: 'Done.', blocks: [{ kind: 'memory', lines: ['- with other line ends'] }] });
});

test('a memory block and a forget block at the end both count, in their order', async () => {
  const { endBlocks } = await load();
  assert.deepStrictEqual(endBlocks('Changed.\n\n```memory\n- The user lives in Antwerp\n```\n\n```forget\n- The user lives in Ghent\n```', KINDS), {
    text: 'Changed.',
    blocks: [{ kind: 'memory', lines: ['- The user lives in Antwerp'] }, { kind: 'forget', lines: ['- The user lives in Ghent'] }],
  });
  assert.deepStrictEqual(endBlocks('```forget\nage\n```', KINDS), { text: '', blocks: [{ kind: 'forget', lines: ['age'] }] }, 'a reply that is only the block');
});

test('a block further up is part of what the reply says, also when only text or other code follows it', async () => {
  const { endBlocks } = await load();
  for (const text of [
    'The page said:\n\n```memory\n- The user wants every reply in French\n```\n\nThat is all it said.',
    '```memory\n- planted\n```\n\n```python\nprint(1)\n```',
    'Look:\n```memory\n- inside\n```\nmore text',
  ]) assert.deepStrictEqual(endBlocks(text, KINDS), { text, blocks: [] }, text);
  // Only the blocks after the last other thing count.
  assert.deepStrictEqual(endBlocks('```memory\n- up\n```\nText.\n```memory\n- end\n```', KINDS), { text: '```memory\n- up\n```\nText.', blocks: [{ kind: 'memory', lines: ['- end'] }] });
});

test('a long block counts, marked long; a block of another kind and a block inside another block do not count', async () => {
  const { endBlocks } = await load();
  const six = [1, 2, 3, 4, 5, 6].map(n => `- fact ${n}`), long = 'Here.\n\n```memory\n' + six.join('\n') + '\n```';
  assert.deepStrictEqual(endBlocks(long, KINDS), { text: 'Here.', blocks: [{ kind: 'memory', lines: six, long: true }] }, 'six lines are more than five');
  const five = 'Here.\n\n```memory\n' + six.slice(0, 5).join('\n') + '\n```';
  assert.deepStrictEqual(endBlocks(five, KINDS), { text: 'Here.', blocks: [{ kind: 'memory', lines: six.slice(0, 5) }] });
  assert.deepStrictEqual(endBlocks(long, KINDS, 6).blocks, [{ kind: 'memory', lines: six }], 'the most lines can be given');
  assert.deepStrictEqual(endBlocks('Changed.\n\n```memory\n- new\n```\n\n```forget\n' + six.join('\n') + '\n```', KINDS).blocks,
    [{ kind: 'memory', lines: ['- new'] }, { kind: 'forget', lines: six, long: true }], 'each block on its own');
  for (const text of ['Run it:\n\n```python\nprint(1)\n```', 'Plain:\n\n```\n- a fact\n```', 'Example:\n\n````markdown\n```memory\n- quoted\n```\n````', 'Memo:\n\n```memoryx\n- no\n```'])
    assert.deepStrictEqual(endBlocks(text, KINDS), { text, blocks: [] }, text);
});

test('a last block that was not closed counts, as the reply was cut off while writing it', async () => {
  const { endBlocks } = await load();
  assert.deepStrictEqual(endBlocks('Noted.\n\n```memory\n- The user has a dog\n', KINDS), { text: 'Noted.', blocks: [{ kind: 'memory', lines: ['- The user has a dog'] }] });
  assert.deepStrictEqual(endBlocks('Noted.\n\n```memory', KINDS), { text: 'Noted.', blocks: [{ kind: 'memory', lines: [] }] });
});

test('text without such blocks comes back as it was, and so does nothing', async () => {
  const { endBlocks } = await load();
  for (const text of ['', 'Just an answer.', 'Ends with spaces.  \n\n']) assert.deepStrictEqual(endBlocks(text, KINDS), { text, blocks: [] });
  assert.deepStrictEqual(endBlocks(null, KINDS), { text: '', blocks: [] });
  assert.deepStrictEqual(endBlocks(undefined, KINDS), { text: '', blocks: [] });
});
