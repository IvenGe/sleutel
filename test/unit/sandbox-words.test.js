'use strict';
// What a step and the model are told when the server replaced a sandbox, and while the extra packages of an
// environment wait their turn (web/app/sandbox/words.js), checked without a browser.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), fs = require('fs'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'sandbox', 'words.js');
const load = () => import(pathToFileURL(FILE));

test('the module imports nothing, so a step and the terminal can use it as they are', () => {
  assert.doesNotMatch(fs.readFileSync(FILE, 'utf8'), /^\s*import\b/m);
});

const REASONS = [
  ['room', 'was replaced to make room for another one'],
  ['settings', 'was made again because the settings of its environment changed'],
  ['idle', 'was replaced because it had not been used for a while'],
  ['disk', 'was stopped because its workspace went over its disk limit, and started again'],
  ['gone', 'was started again because it was gone after a restart of the server'],
  ['later', 'was replaced'],
];

test('replacedLine: why the sandbox was replaced, for every reason the runner gives and one it may give later', async () => {
  const { replacedLine } = await load();
  for (const [reason, why] of REASONS) {
    assert.strictEqual(replacedLine({ reason }), `The sandbox ${why}`, reason);
    assert.strictEqual(replacedLine({ reason, jobs: [] }), `The sandbox ${why}`, reason + ' without jobs');
    assert.strictEqual(replacedLine({ reason }, 'Web'), `The sandbox of “Web” ${why}`, reason + ' with where');
  }
});

test('replacedLine: the jobs that stopped with it', async () => {
  const { replacedLine } = await load();
  const room = jobs => replacedLine({ reason: 'room', jobs });
  assert.strictEqual(room(['build']), 'The sandbox was replaced to make room for another one; the job build stopped');
  assert.strictEqual(room(['build', 'serve']), 'The sandbox was replaced to make room for another one; the jobs build and serve stopped');
  assert.strictEqual(room(['a', 'b', 'c']), 'The sandbox was replaced to make room for another one; the jobs a, b and c stopped');
  assert.strictEqual(room(['a', 'b', 'c', 'd', 'e', 'f', 'g']), 'The sandbox was replaced to make room for another one; the jobs a, b, c, d, e and 2 more stopped');
  assert.strictEqual(room(['a', 'b', 'c', 'd', 'e']), 'The sandbox was replaced to make room for another one; the jobs a, b, c, d and e stopped');
  assert.strictEqual(replacedLine({ reason: 'idle', jobs: ['serve'] }, 'Web'), 'The sandbox of “Web” was replaced because it had not been used for a while; the job serve stopped');
});

test('replacedLine: a job name is text, without control characters, at most 40 characters, and an empty one is left out', async () => {
  const { replacedLine } = await load();
  const room = jobs => replacedLine({ reason: 'room', jobs });
  assert.strictEqual(room(['<b>x</b>']), 'The sandbox was replaced to make room for another one; the job <b>x</b> stopped', 'kept as text: the step sets textContent');
  assert.strictEqual(room(['bu\nild\u0007', '\u0000\u001f\u007f']), 'The sandbox was replaced to make room for another one; the job build stopped');
  assert.strictEqual(room(['  serve  ', '', '   ']), 'The sandbox was replaced to make room for another one; the job serve stopped');
  assert.strictEqual(room(['x'.repeat(60)]), `The sandbox was replaced to make room for another one; the job ${'x'.repeat(40)} stopped`);
  assert.strictEqual(room([7, null]), 'The sandbox was replaced to make room for another one; the jobs 7 and null stopped', 'what the sandbox gives is read as text');
  assert.strictEqual(room('build'), 'The sandbox was replaced to make room for another one', 'jobs that are not a list are none');
});

test('replacedLine: nothing without a reason', async () => {
  const { replacedLine } = await load();
  for (const x of [null, undefined, {}, 'room', { reason: 5 }, { jobs: ['a'] }, []]) assert.strictEqual(replacedLine(x), '', JSON.stringify(x));
  assert.strictEqual(replacedLine(null, 'Web'), '');
});

test('placeLine: where the extra packages of an environment are in line', async () => {
  const { placeLine } = await load();
  assert.strictEqual(placeLine(1, 'Web'), 'The extra packages of “Web” wait until the software of other environments is installed: this one is next in line.');
  assert.strictEqual(placeLine(3, ''), 'The extra packages of this environment wait until the software of other environments is installed: this one is number 3 in line.');
  assert.strictEqual(placeLine(2), 'The extra packages of this environment wait until the software of other environments is installed: this one is number 2 in line.');
});
