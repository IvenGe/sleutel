'use strict';
// One command at a time per sandbox (lib/queue.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const createQueue = require('../../lib/queue');
const { settle } = require('./fakes');

// A command that runs until the test lets it end: job.run is what the queue is given, job.end(answer) or
// job.fail(error) ends it.
function job(name, seen) {
  const j = { run: () => { seen.push(`${name} starts`); return new Promise((end, fail) => { j.end = v => { seen.push(`${name} ends`); end(v); }; j.fail = fail; }); } };
  return j;
}

test('two commands for one sandbox run one after the other, in the order they came', async () => {
  const { queued } = createQueue(), seen = [], a = job('a', seen), b = job('b', seen), c = job('c', seen);
  const answers = [queued('box-1', a.run), queued('box-1', b.run), queued('box-1', c.run)];
  await settle(); assert.deepEqual(seen, ['a starts']);
  a.end('answer of a'); await settle(); assert.deepEqual(seen, ['a starts', 'a ends', 'b starts']);
  b.end('answer of b'); await settle(); c.end('answer of c');
  assert.deepEqual(await Promise.all(answers), ['answer of a', 'answer of b', 'answer of c'], 'everyone gets the answer to their own command');
  assert.deepEqual(seen, ['a starts', 'a ends', 'b starts', 'b ends', 'c starts', 'c ends']);
});

test('commands for different sandboxes do not wait for each other', async () => {
  const { queued } = createQueue(), seen = [], a = job('a', seen), b = job('b', seen);
  queued('box-1', a.run); queued('box-2', b.run);
  await settle();
  assert.deepEqual(seen, ['a starts', 'b starts']);
});

test('a command that fails does not hold up the next one, and its failure goes to the one who asked for it', async () => {
  const { queued } = createQueue(), seen = [], a = job('a', seen), b = job('b', seen);
  const first = queued('box-1', a.run), second = queued('box-1', b.run);
  await settle(); a.fail(new Error('a went wrong'));
  await assert.rejects(first, /a went wrong/);
  await settle(); assert.deepEqual(seen, ['a starts', 'b starts']);
  b.end('fine'); assert.equal(await second, 'fine');
});

test('a sandbox has work from the moment a command is queued until its last one is done', async () => {
  const { queued, busy } = createQueue(), seen = [], a = job('a', seen), b = job('b', seen);
  assert.equal(busy.has('box-1'), false);
  const first = queued('box-1', a.run);
  assert.equal(busy.has('box-1'), true, 'at once, before the command has started');
  const second = queued('box-1', b.run);
  await settle(); a.end(); await first; await settle();
  assert.equal(busy.has('box-1'), true, 'the second one is still running');
  assert.equal(busy.has('box-2'), false);
  b.end(); await second;
  assert.equal(busy.has('box-1'), false);
});

test('the other parts can only ask whether a sandbox has work', () => {
  const { busy } = createQueue();
  assert.deepEqual(Object.keys(busy), ['has']);
});
