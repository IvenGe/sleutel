'use strict';
// Running one program inside a sandbox (lib/exec.js): what every program gets without asking, and what the part
// that starts it can say differently.
const test = require('node:test');
const assert = require('node:assert/strict');
const createExec = require('../../lib/exec');

const BOX = 'sbx-0123456789abcdef0123', PATH = 'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const BASE = ['HOME=/home/sandbox', 'LANG=C.UTF-8', 'PYTHONUNBUFFERED=1', 'PIP_USER=1', 'MPLBACKEND=Agg', PATH];
// calls: what the Docker client was asked to run: [the container, the program, how].
function setup() {
  const calls = [], answer = { stdout: Buffer.from('out'), stderr: Buffer.alloc(0), cut: false, late: false, exit: 0 };
  return { calls, answer, ...createExec({ dockerExec: async (...a) => { calls.push(a); return answer; } }) };
}

test('a program runs as the sandbox user, in /workspace, with the basic variables, and half a megabyte of its output is kept', async () => {
  const r = setup();
  assert.equal(await r.exec(BOX, ['ls', '-la']), r.answer, 'what Docker says about it goes back as it is');
  assert.deepEqual(r.calls, [[BOX, { Cmd: ['ls', '-la'], User: '1000:1000', WorkingDir: '/workspace', Env: BASE }, { limit: 512 * 1024 }]]);
});

test('extra variables come after the basic ones; one with the name of a basic variable takes its place', async () => {
  const r = setup();
  await r.exec(BOX, ['env'], { env: ['SLEUTEL_ENV=work', 'LANG=nl_NL.UTF-8', 'EMPTY=', 'A=b=c'] });
  assert.deepEqual(r.calls[0][1].Env, ['HOME=/home/sandbox', 'LANG=nl_NL.UTF-8', 'PYTHONUNBUFFERED=1', 'PIP_USER=1', 'MPLBACKEND=Agg', 'SLEUTEL_ENV=work', 'EMPTY=', 'A=b=c', PATH]);
});

// The image puts the user's own folders (~/.local/bin) first on its PATH: a program of the user called du or sh
// there would run in place of the runner's, and tell it what the user likes.
test('programs are looked up in the folders of the system only, whatever PATH the extra variables name', async () => {
  const r = setup();
  await r.exec(BOX, ['du', '-sxm', '/workspace'], { env: ['PATH=/home/sandbox/.local/bin:/usr/bin'] });
  assert.deepEqual(r.calls[0][1].Env.filter(e => e.startsWith('PATH=')), [PATH]);
  assert.ok(!PATH.includes('/home/') && !PATH.includes('/workspace') && !PATH.includes('/tmp'), 'no folder the user can write to');
});

test('the user, the cap on output, what goes in and how long it may take can be said per program', async () => {
  const r = setup(), stdin = Buffer.from('data');
  await r.exec(BOX, ['cat'], { user: '0:0', limit: 256, stdin, timeoutMs: 20000, detach: true });
  assert.deepEqual(r.calls, [[BOX, { Cmd: ['cat'], User: '0:0', WorkingDir: '/workspace', Env: BASE }, { limit: 256, stdin, timeoutMs: 20000, detach: true }]]);
});

test('a small file is written by a program that gets the name of the file as a word of its own', async () => {
  const r = setup();
  await r.put(BOX, '/tmp/.sleutel/start.sh', 'echo "hi"\n');
  await r.put(BOX, '/tmp/.sleutel/n', 42);
  assert.deepEqual(r.calls.map(c => [c[1].Cmd, c[1].User, c[2]]), [
    [['sh', '-c', 'umask 022; rm -f -- "$1"; cat > "$1"', '_', '/tmp/.sleutel/start.sh'], '1000:1000', { limit: 512 * 1024, stdin: Buffer.from('echo "hi"\n') }],
    [['sh', '-c', 'umask 022; rm -f -- "$1"; cat > "$1"', '_', '/tmp/.sleutel/n'], '1000:1000', { limit: 512 * 1024, stdin: Buffer.from('42') }]]);
});

// A program of the runner that must not start in a folder the user can write (the sweep's Python, which would import
// a module of that name from there) says where it starts.
test('a program can start in another folder than /workspace', async () => {
  const r = setup();
  await r.exec(BOX, ['python3', '-I', '-c', 'pass'], { dir: '/' });
  assert.deepEqual(r.calls, [[BOX, { Cmd: ['python3', '-I', '-c', 'pass'], User: '1000:1000', WorkingDir: '/', Env: BASE }, { limit: 512 * 1024 }]]);
});
