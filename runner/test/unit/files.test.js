'use strict';
// The user's files on their way into and out of a sandbox (lib/files.js): what a file that comes along is called
// in the sandbox, which files are passed over, how the files a command left are listed, and who may fetch one.
const test = require('node:test');
const assert = require('node:assert/strict');
const createFiles = require('../../lib/files');
const createInventory = require('../../lib/inventory');
const { fakeClock, fakeDocker, fakeExec, dockerError } = require('./fakes');

const ANN = 'aaaaaaaa1111', BOB = 'bbbbbbbb2222', BOX = 'sbx-0123456789abcdef0123', OTHER = 'sbx-000000000000000000b1';
// Ann has one sandbox and Bob has one. lastUse: when each sandbox was last used.
function setup() {
  const clock = fakeClock(), docker = fakeDocker({ clock }), exec = fakeExec(), lastUse = new Map();
  docker.box(BOX, { labels: { 'sleutel.owner': ANN } }); docker.box(OTHER, { labels: { 'sleutel.owner': BOB } });
  return { clock, docker, exec, lastUse, ...createFiles({ exec, owned: createInventory({ docker }).owned, lastUse, clock }) };
}
const b64 = text => Buffer.from(text).toString('base64');
const refused = (promise, code, text) => assert.rejects(promise, e => { assert.equal(e.code, code, e.message); assert.equal(e.message, text); return true; });

test('a file that comes along with a command is written to /workspace/data, by a program that gets its name as a word of its own', async () => {
  const r = setup();
  await r.putFiles(BOX, [{ name: 'sales.csv', b64: b64('a;b\n1;2\n') }]);
  assert.deepEqual(r.exec.calls.map(c => [c.name, c.cmd, c.how]), [[BOX, ['sh', '-c', 'umask 022; cat > "/workspace/data/$1"', '_', 'sales.csv'], { stdin: Buffer.from('a;b\n1;2\n') }]]);
});

test('the name of a file is only its last part, without anything a shell or a path could trip over', async () => {
  const r = setup(), names = ['report (final) v1.2.pdf', '../../etc/passwd', 'C:\\Users\\ann\\notes.txt', 'naïve résumé.txt', '$(rm -rf ~).sh', 'a"b\'c;d|e.txt', 'folder/', '', undefined, 42, 'x'.repeat(200) + '.csv'];
  await r.putFiles(BOX, names.map(name => ({ name, b64: b64('x') })));
  assert.deepEqual(r.exec.calls.map(c => c.cmd[4]), ['report (final) v1.2.pdf', 'passwd', 'notes.txt', 'na_ve r_sum_.txt', '_(rm -rf _).sh', 'a_b_c_d_e.txt', 'file', 'file', 'file', '42', 'x'.repeat(120)]);
});

test('a file without bytes, or with more than 25 MB of them, is passed over; at most thirty files are taken', async () => {
  const r = setup();
  await r.putFiles(BOX, [{ name: 'empty.txt', b64: '' }, { name: 'nothing.txt' }, { name: 'not-base64.txt', b64: '!!!' },
    { name: 'too-big.bin', b64: Buffer.alloc(25e6 + 1).toString('base64') }, { name: 'just-fits.bin', b64: Buffer.alloc(25e6).toString('base64') }]);
  assert.deepEqual(r.exec.calls.map(c => [c.cmd[4], c.how.stdin.length]), [['just-fits.bin', 25e6]]);
  r.exec.forget();
  await r.putFiles(BOX, Array.from({ length: 31 }, (x, i) => ({ name: `f${i}.txt`, b64: b64('x') })));
  assert.deepEqual(r.exec.calls.map(c => c.cmd[4]), Array.from({ length: 30 }, (x, i) => `f${i}.txt`));
  r.exec.forget(); await r.putFiles(BOX, undefined); await r.putFiles(BOX, []);
  assert.deepEqual(r.exec.calls, []);
});

test('when a file cannot be written, the files after it are not tried and the command hears it', async () => {
  const r = setup();
  r.exec.answer('cat >', c => c.cmd[4] === 'b.txt' ? new Error('exec start failed 409') : {});
  await assert.rejects(r.putFiles(BOX, ['a.txt', 'b.txt', 'c.txt'].map(name => ({ name, b64: b64('x') }))), /exec start failed 409/);
  assert.deepEqual(r.exec.calls.map(c => c.cmd[4]), ['a.txt', 'b.txt']);
});

test('the files a command left in /workspace/out are listed with their size, at most fifty of them', async () => {
  const r = setup();
  r.exec.answer('find .', { stdout: '2048\tplot.png\n12\tsub/dir/a b.txt\n5\todd\tname.txt\n\n' });
  assert.deepEqual(await r.outFiles(BOX), [{ path: 'plot.png', size: 2048 }, { path: 'sub/dir/a b.txt', size: 12 }, { path: 'odd\tname.txt', size: 5 }]);
  assert.deepEqual(r.exec.calls.map(c => [c.name, c.cmd, c.how]), [[BOX, ['sh', '-c', 'cd /workspace/out 2>/dev/null && find . -maxdepth 3 -type f -size -50M -printf "%s\\t%P\\n" | head -50'], { limit: 65536 }]]);
  r.exec.answer('find .', { stdout: '', exit: 1 });                      // there is no such folder
  assert.deepEqual(await r.outFiles(BOX), []);
});

test('one file is fetched from /workspace/out of a sandbox of the user, as bytes, and that counts as using the sandbox', async () => {
  const r = setup(), bytes = Buffer.from([137, 80, 78, 71, 0, 255]);
  r.exec.answer('cat --', { stdout: bytes });
  r.clock.tick(5000);
  assert.deepEqual(await r.readFile({ owner: ANN, box: BOX, path: 'sub/plot.png' }), bytes);
  assert.deepEqual(r.exec.calls.map(c => [c.name, c.cmd, c.how]), [[BOX, ['cat', '--', '/workspace/out/sub/plot.png'], { limit: 50 * 1024 * 1024 }]]);
  assert.equal(r.lastUse.get(BOX), r.clock());
  await r.readFile({ owner: ANN, box: BOX, path: '///plot.png' });
  assert.equal(r.exec.calls[1].cmd[2], '/workspace/out/plot.png', 'slashes in front are dropped');
});

test('nobody fetches a file from the sandbox of somebody else, or from one that is not there', async () => {
  const r = setup();
  await refused(r.readFile({ owner: ANN, box: OTHER, path: 'plot.png' }), 404, 'not found');
  await refused(r.readFile({ owner: ANN, box: 'sbx-00000000000000000000', path: 'plot.png' }), 404, 'not found');
  for (const box of [undefined, '', 'sbx-123', BOX + '/../' + OTHER, 42]) await refused(r.readFile({ owner: ANN, box, path: 'plot.png' }), 400, 'box');
  assert.deepEqual(r.exec.calls, []);
});

test('a path that leaves /workspace/out, or that is no path, is refused before the sandbox is asked', async () => {
  const r = setup();
  for (const path of [undefined, '', '/', '..', '../data/secret.txt', 'a/../../b', 'a//b', 'a/']) await refused(r.readFile({ owner: ANN, box: BOX, path }), 400, 'bad path');
  assert.deepEqual(r.exec.calls, []);
  await refused(r.readFile({ owner: ANN, box: OTHER, path: '../x' }), 404, 'not found');     // whose sandbox it is comes first
  await refused(r.readFile({ owner: ANN, box: 'nonsense', path: '../x' }), 400, 'box');
});

test('a file that is not there is a 404, and does not count as using the sandbox', async () => {
  const r = setup();
  r.exec.answer('cat --', { exit: 1, stderr: 'cat: /workspace/out/gone.txt: No such file or directory' });
  await refused(r.readFile({ owner: ANN, box: BOX, path: 'gone.txt' }), 404, 'not found');
  assert.equal(r.lastUse.has(BOX), false);
});

// Kept from the runner as it was: only whose sandbox it is gets looked at, not whether it runs. Asking a stopped
// sandbox for a file gives the error of Docker, which the HTTP layer turns into a 500.
test('what Docker says about a sandbox that cannot be asked goes up as it is', async () => {
  const r = setup();
  r.docker.containers.get(BOX).running = false;
  r.exec.answer('cat --', dockerError(409, 'container is not running'));
  await assert.rejects(r.readFile({ owner: ANN, box: BOX, path: 'plot.png' }), { status: 409 });
  r.docker.answer('GET', `/containers/${BOX}/json`, dockerError(500, 'Docker is restarting'));
  await assert.rejects(r.readFile({ owner: ANN, box: BOX, path: 'plot.png' }), { status: 500 });
});
