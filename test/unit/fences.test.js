'use strict';
// Code blocks a text ends inside of (web/app/files/fences.js), checked without a browser.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'files', 'fences.js')));

test('openFence: nothing is open in text without code, or with every code block closed', async () => {
  const { openFence } = await load();
  for (const text of ['', 'plain text', 'Here:\n\n```python\nprint(1)\n```\n\nDone.', '~~~\ncode\n~~~', '````markdown report.pdf\n# Report\n```py\nx\n```\n````', null, undefined])
    assert.strictEqual(openFence(text), '', JSON.stringify(text));
});

test('openFence: a text that stops inside a code block gives the fence that closes it', async () => {
  const { openFence } = await load();
  assert.strictEqual(openFence('Here it is:\n\n```python\nprint("half a scr'), '```');
  assert.strictEqual(openFence('~~~ js\nlet a'), '~~~');
  assert.strictEqual(openFence('````markdown report.docx\n# Title\n```py\ncode\n```\nmore'), '````', 'a shorter fence inside is code, and so is the one that closes it');
  assert.strictEqual(openFence('```\na\n```\n\n```bash\nls'), '```', 'the second block is the open one');
  assert.strictEqual(openFence('```\nstill code\n~~~\n'), '```', 'a fence of the other sign does not close it');
  assert.strictEqual(openFence('```\nstill code\n``` not a fence\n'), '```', 'a fence with text after it does not close it');
  assert.strictEqual(openFence('```js\r\nwindows lines\r\n'), '```');
});

test('openFence: the fence that closes has the indent of the one that opened, so a block in a list item closes in that item', async () => {
  const { openFence } = await load();
  assert.strictEqual(openFence('1. Run this:\n   ```bash\n   ls -la'), '   ```');
  assert.strictEqual(openFence('- a\n  - b\n      ```\n      deep'), '      ```');
});

test('openFence: backticks with a backtick after them are code within a line, and a fence in a quote ends with the quote', async () => {
  const { openFence } = await load();
  assert.strictEqual(openFence('```js``` is code within a line'), '');
  assert.strictEqual(openFence('> ```py\n> print(1)'), '');
});

test('closeFence: adds the closing fence on a line of its own, and leaves a text with nothing open as it is', async () => {
  const { closeFence } = await load();
  assert.strictEqual(closeFence('Here:\n```python\nprint("half'), 'Here:\n```python\nprint("half\n```');
  assert.strictEqual(closeFence('```\ncode\n\n\n'), '```\ncode\n```');
  assert.strictEqual(closeFence('1. Run:\n   ```bash\n   ls'), '1. Run:\n   ```bash\n   ls\n   ```');
  for (const text of ['done', 'a\n```\nb\n```', '']) assert.strictEqual(closeFence(text), text);
});
