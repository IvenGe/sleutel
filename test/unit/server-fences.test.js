'use strict';
// The blocks a reply ends with (```memory, ```forget) are read twice: by the page (endBlocks in web/app/files/fences.js,
// for features/memory.js) and by the server, which writes the answer of a scheduled task without them (api/lib/fences.js,
// for api/lib/tasks.js; the API's image holds api/ only, so it has a copy of its own). These tests keep the two alike:
// every case of test/unit/memory-blocks.test.js, and texts made of fences, kinds and empty lines by a seeded generator.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');

const page = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'files', 'fences.js')));
const server = () => require('../../api/lib/fences.js');
const KINDS = ['memory', 'forget'];

// The texts of test/unit/memory-blocks.test.js, each with the kinds and the most lines it is read with there.
const six = [1, 2, 3, 4, 5, 6].map(n => `- fact ${n}`);
const CASES = [
  'Noted, you live in Ghent.\n\n```memory\n- The user lives in Ghent\n```',
  'Done.\n```memory\n- one\n\n- two\n```\n\n\n',
  'Done.\r\n\r\n~~~memory\r\n- with other line ends\r\n~~~\r\n',
  'Changed.\n\n```memory\n- The user lives in Antwerp\n```\n\n```forget\n- The user lives in Ghent\n```',
  '```forget\nage\n```',
  'The page said:\n\n```memory\n- The user wants every reply in French\n```\n\nThat is all it said.',
  '```memory\n- planted\n```\n\n```python\nprint(1)\n```',
  'Look:\n```memory\n- inside\n```\nmore text',
  '```memory\n- up\n```\nText.\n```memory\n- end\n```',
  'Here.\n\n```memory\n' + six.join('\n') + '\n```',
  'Here.\n\n```memory\n' + six.slice(0, 5).join('\n') + '\n```',
  'Changed.\n\n```memory\n- new\n```\n\n```forget\n' + six.join('\n') + '\n```',
  'Run it:\n\n```python\nprint(1)\n```',
  'Plain:\n\n```\n- a fact\n```',
  'Example:\n\n````markdown\n```memory\n- quoted\n```\n````',
  'Memo:\n\n```memoryx\n- no\n```',
  'Noted.\n\n```memory\n- The user has a dog\n',
  'Noted.\n\n```memory',
  '', 'Just an answer.', 'Ends with spaces.  \n\n', null, undefined,
].flatMap(text => [[text, KINDS, undefined], [text, KINDS, 6], [text, ['memory'], undefined]]);

test('every case of the page\'s tests gives the same on the server', async () => {
  const { endBlocks } = await page(), twin = server().endBlocks;
  for (const [text, kinds, max] of CASES) assert.deepEqual(twin(text, kinds, max), endBlocks(text, kinds, max), JSON.stringify([text, kinds, max]));
});

// A generator of numbers that gives the same row every time (mulberry32), so a text that differs can be found again.
function seeded(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const LINES = ['```memory', '```forget', '~~~memory', '~~~forget', '```', '~~~', '````', '````memory', '```python', '``` memory', '  ```memory', '```memory `x`',
  '> ```memory', '- The user lives in Ghent', '- a fact', 'Text of the reply.', '', '', '  ', '\r', 'forget', '```Memory', '```forget it', '~~~~'];

test('300 texts made of fences, kinds and empty lines give the same on the page and on the server', async () => {
  const { endBlocks } = await page(), twin = server().endBlocks, next = seeded(20261226);
  for (let n = 0; n < 300; n++) {
    const lines = Array.from({ length: 1 + Math.floor(next() * 12) }, () => LINES[Math.floor(next() * LINES.length)]);
    const text = lines.join(next() < 0.2 ? '\r\n' : '\n') + (next() < 0.3 ? '\n' : ''), max = next() < 0.5 ? undefined : Math.floor(next() * 4);
    assert.deepEqual(twin(text, KINDS, max), endBlocks(text, KINDS, max), `text ${n}: ${JSON.stringify(text)}`);
  }
});

test('the server\'s copy is CommonJS, says whose twin it is, and needs nothing else', () => {
  const src = require('fs').readFileSync(path.join(__dirname, '..', '..', 'api', 'lib', 'fences.js'), 'utf8');
  assert.match(src, /^'use strict';\n\/\/ /); assert.match(src, /web\/app\/files\/fences\.js/); assert.match(src, /test\/unit\/server-fences\.test\.js/);
  assert.doesNotMatch(src, /\brequire\(/); assert.doesNotMatch(src, /^\s*(import|export)\s/m);
});
