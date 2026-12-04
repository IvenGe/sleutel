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
// What http.js hands a route for a file: download(size) begins the answer, and the bytes are written to what it gives.
// got: { size, bytes, ended, destroyed }.
function receiver() {
  const got = { size: null, bytes: Buffer.alloc(0), ended: false, destroyed: false };
  const download = size => { got.size = size; return { write: c => { got.bytes = Buffer.concat([got.bytes, Buffer.from(c)]); return true; }, end: () => { got.ended = true; }, destroy: () => { got.destroyed = true; } }; };
  return { got, download };
}
const STAT = '[ -f "$1" ] && exec stat -L -c %s -- "$1"';
const PUT = 'umask 022; mkdir -p /workspace/data 2>/dev/null; [ -d /workspace/data ] || exit 3; cat > "/workspace/data/$1"';
const OUT = 'if [ -e /workspace/out ] && [ ! -d /workspace/out ]; then exit 3; fi; cd /workspace/out 2>/dev/null && find . -maxdepth 3 -type f -size -50M -printf "%s\\t%P\\n" | head -50';
const refused = (promise, code, text) => assert.rejects(promise, e => { assert.equal(e.code, code, e.message); assert.equal(e.message, text); return true; });

test('a file that comes along with a command is written to /workspace/data, by a program that gets its name as a word of its own', async () => {
  const r = setup();
  assert.equal(await r.putFiles(BOX, [{ name: 'sales.csv', b64: b64('a;b\n1;2\n') }]), '', 'nothing to say: it is in');
  assert.deepEqual(r.exec.calls.map(c => [c.name, c.cmd, c.how]), [[BOX, ['sh', '-c', PUT, '_', 'sales.csv'], { stdin: Buffer.from('a;b\n1;2\n'), limit: 4096 }]]);
});

test('a name of only dots is no name: it would be the folder itself or the one above it', async () => {
  const r = setup();
  await r.putFiles(BOX, ['.', '..', '...', '.env', '..hidden'].map(name => ({ name, b64: b64('x') })));
  assert.deepEqual(r.exec.calls.map(c => c.cmd[4]), ['file', 'file', 'file', '.env', '..hidden']);
});

// The command still runs (it may be the one that clears the way); run.js puts what putFiles says in its answer.
test('a file that cannot be written is told, with what went wrong, and the files after it are not tried', async () => {
  const r = setup();
  r.exec.answer('cat >', c => c.cmd[4] === 'b.txt' ? { exit: 2, stderr: 'sh: 1: cannot create /workspace/data/b.txt: No space left on device\n' } : {});
  assert.equal(await r.putFiles(BOX, ['a.txt', 'b.txt', 'c.txt'].map(name => ({ name, b64: b64('x') }))),
    'The file b.txt that came along with this command could not be written to /workspace/data (cannot create /workspace/data/b.txt: No space left on device), and the files after it were not tried. They come along again with the next command.');
  assert.deepEqual(r.exec.calls.map(c => c.cmd[4]), ['a.txt', 'b.txt']);
});

test('when a file of the name data stands in the way of the folder, no file goes in and the answer says why', async () => {
  const r = setup();
  r.exec.answer('cat >', { exit: 3 });
  assert.equal(await r.putFiles(BOX, ['a.txt', 'b.txt'].map(name => ({ name, b64: b64('x') }))),
    'The files that came along with this command could not be put in /workspace/data: a file of that name is in the way of the folder. Move that file away; the files come along again with the next command.');
  assert.equal(r.exec.calls.length, 1);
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
  assert.deepEqual(await r.outFiles(BOX), { files: [{ path: 'plot.png', size: 2048 }, { path: 'sub/dir/a b.txt', size: 12 }, { path: 'odd\tname.txt', size: 5 }] });
  assert.deepEqual(r.exec.calls.map(c => [c.name, c.cmd, c.how]), [[BOX, ['sh', '-c', OUT], { limit: 65536 }]]);
  r.exec.answer('find .', { stdout: '', exit: 1 });                      // there is no such folder
  assert.deepEqual(await r.outFiles(BOX), { files: [] });
});

test('when a file of the name out stands in the way of the folder, nothing is listed and the answer says why', async () => {
  const r = setup();
  r.exec.answer('find .', { exit: 3 });
  assert.deepEqual(await r.outFiles(BOX), { files: [], note: 'Files left in /workspace/out cannot be offered for download: a file of that name is in the way of the folder. Move that file away and make the folder again.' });
});

test('one file is fetched from /workspace/out of a sandbox of the user: its size first, then its bytes as they are read', async () => {
  const r = setup(), bytes = Buffer.from([137, 80, 78, 71, 0, 255]), { got, download } = receiver();
  r.exec.answer('stat -L', { stdout: '6\n' }).answer('head -c', { stdout: bytes });
  r.clock.tick(5000);
  await r.readFile({ owner: ANN, box: BOX, path: 'sub/plot.png' }, download);
  assert.deepEqual(got, { size: 6, bytes, ended: true, destroyed: false });
  assert.deepEqual(r.exec.calls.map(c => [c.name, c.cmd]), [[BOX, ['sh', '-c', STAT, '_', '/workspace/out/sub/plot.png']], [BOX, ['head', '-c', '6', '--', '/workspace/out/sub/plot.png']]]);
  assert.deepEqual(r.exec.calls[0].how, { limit: 256 });
  assert.deepEqual(Object.keys(r.exec.calls[1].how), ['stdout', 'limit', 'timeoutMs'], 'the bytes go straight on, they are not kept');
  assert.equal(r.lastUse.get(BOX), r.clock(), 'that counts as using the sandbox');
  await r.readFile({ owner: ANN, box: BOX, path: '///plot.png' }, receiver().download);
  assert.equal(r.exec.calls[2].cmd[4], '/workspace/out/plot.png', 'slashes in front are dropped');
});

test('a file over 50 MB is refused with a 413 that says how large it is, before anything is sent', async () => {
  const r = setup(), { got, download } = receiver();
  r.exec.answer('stat -L', { stdout: String(50 * 1048576 + 1) });
  await refused(r.readFile({ owner: ANN, box: BOX, path: 'big.zip' }, download), 413, 'This file is 51 MB, more than the 50 MB that can be fetched from the sandbox. Make it smaller in the sandbox, or split it into parts.');
  assert.deepEqual([got.size, r.exec.ran('head -c').length], [null, 0]);
  r.exec.answer('stat -L', { stdout: String(50 * 1048576) }).answer('head -c', { stdout: 'x' });
  await r.readFile({ owner: ANN, box: BOX, path: 'big.zip' }, download);
  assert.equal(got.size, 50 * 1048576, 'exactly 50 MB can be fetched');
});

test('a file that changed while it was sent is broken off, so that nobody gets something else than was asked for', async () => {
  const r = setup(), { got, download } = receiver();
  r.exec.answer('stat -L', { stdout: '10' }).answer('head -c', { stdout: 'short' });                 // it shrank on the way
  await r.readFile({ owner: ANN, box: BOX, path: 'log.txt' }, download);
  assert.deepEqual([got.size, got.ended, got.destroyed], [10, false, true]);
  const late = receiver();
  r.exec.answer('head -c', { stdout: '0123456789', late: true });
  await r.readFile({ owner: ANN, box: BOX, path: 'log.txt' }, late.download);
  assert.deepEqual([late.got.ended, late.got.destroyed], [false, true], 'and so is one that took too long');
  assert.equal(r.lastUse.has(BOX), false);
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

test('a file that is not there, or that is no file, is a 404, and does not count as using the sandbox', async () => {
  const r = setup();
  r.exec.answer('stat -L', { exit: 1 });                               // no file there, or a folder
  await refused(r.readFile({ owner: ANN, box: BOX, path: 'gone.txt' }, receiver().download), 404, 'not found');
  assert.equal(r.lastUse.has(BOX), false);
});

// A stopped sandbox used to be asked all the same, and the error of Docker became a 500.
test('a sandbox that is not running says so with a 404, and is not asked for the file', async () => {
  const r = setup();
  r.docker.containers.get(BOX).running = false;
  await refused(r.readFile({ owner: ANN, box: BOX, path: 'plot.png' }, receiver().download), 404, 'This sandbox is not running, so its files cannot be fetched. A command in its chat starts it again.');
  assert.deepEqual(r.exec.calls, []);
  r.docker.answer('GET', `/containers/${BOX}/json`, dockerError(500, 'Docker is restarting'));
  await assert.rejects(r.readFile({ owner: ANN, box: BOX, path: 'plot.png' }, receiver().download), { status: 500 }, 'what Docker says otherwise goes up as it is');
});
