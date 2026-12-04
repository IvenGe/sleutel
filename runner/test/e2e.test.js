'use strict';
// End-to-end test of the runner and the egress proxy against a real Docker. It makes and removes real sandboxes,
// so it only runs when asked:
//
//   SLEUTEL_E2E=1 node --test runner/test/e2e.test.js
//
// Needs: Docker, the sandbox image (SANDBOX_IMAGE, default sleutel-sandbox), the network sleutel_sandbox, and
// internet for the network tests (SLEUTEL_E2E_OFFLINE=1 skips those). Run it as a user that may read the folder
// of Docker's volumes, or point DISK_PROBE at any folder on the same disk.
// SLEUTEL_E2E=slow runs only the test of the clean-up of unused sandboxes, which takes three minutes.
// For a development machine, not the server people use: the runner started here looks after every Sleutel sandbox
// of the Docker it talks to, and the test removes the images with extra software that were made there.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');

const SLOW = process.env.SLEUTEL_E2E === 'slow', ON = SLOW || process.env.SLEUTEL_E2E === '1', OFFLINE = process.env.SLEUTEL_E2E_OFFLINE === '1';
const PORT = 20000 + Math.floor(Math.random() * 20000), TOKEN = 'e2e-' + Math.random().toString(36).slice(2);
const dir = ON ? fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-e2e-')) : '';
const rnd = () => [...Array(12)].map(() => Math.floor(Math.random() * 16).toString(16)).join('');
const ME = rnd(), OTHER = rnd();
const procs = [];

function post(route, body, token = TOKEN, port = PORT) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, path: '/' + route, method: 'POST', headers: { 'content-type': 'application/json', 'content-length': data.length, 'x-runner-token': token } }, res => {
      const c = []; res.on('data', d => c.push(d));
      res.on('end', () => { const buf = Buffer.concat(c); let json = null; try { json = JSON.parse(buf); } catch {} resolve({ status: res.statusCode, json, buf }); });
    });
    req.on('error', reject); req.end(data);
  });
}
// Runs a command and returns the answer; waits through "setup is still running" like the app does. waited: the
// steps it waited for (image: the extra software of the environment was being installed).
async function run(command, extra = {}, waited = [], port = PORT) {
  for (let scripts = 0, images = 0; scripts < 20 && images < 400;) {
    const r = await post('run', { owner: ME, session: 'chat-1', command, ...extra }, TOKEN, port);
    if (r.status !== 200) return { status: r.status, error: r.json && r.json.error };
    if (r.json.setup !== 'running' && r.json.setup !== 'ready') return r.json;
    waited.push(r.json.step || 'scripts');
    if (r.json.step === 'image') { images++; await sleep(1000); } else scripts++;
  }
  throw new Error('setup never finished');
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

let probe = '';
// Starts egress.js or runner.js of this checkout with the settings of this test, and more where a test needs them.
function start(file, more = {}) {
  const env = { ...process.env, PORT: String(PORT), RUNNER_TOKEN: TOKEN, EGRESS_DIR: path.join(dir, 'egress'), EGRESS_HOST_DIR: path.join(dir, 'egress'), DISK_PROBE: probe,
    SANDBOX_IMAGE: process.env.SANDBOX_IMAGE || 'sleutel-sandbox', SANDBOX_MEM_MB: '512', MAX_PER_USER: '3', IDLE_MIN: SLOW ? '0.2' : '60', MAX_DISK_MB: '2048',
    TOTAL_MEM_MB: '1000000', ...more };                                  // other sandboxes on this machine do not decide the outcome
  const p = spawn(process.execPath, [path.join(__dirname, '..', file)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', () => {}); p.stderr.on('data', d => { if (process.env.SLEUTEL_E2E_VERBOSE) process.stderr.write(d); });
  procs.push(p);
  return p;
}
test.before(async () => {
  if (!ON) return;
  fs.chmodSync(dir, 0o755); fs.mkdirSync(path.join(dir, 'egress'), { mode: 0o755 });
  probe = process.env.DISK_PROBE || path.join(execFileSync('docker', ['info', '-f', '{{.DockerRootDir}}']).toString().trim(), 'volumes');
  for (const f of ['egress.js', 'runner.js']) start(f);
  for (let i = 0; i < 50; i++) { try { const r = await post('status', { owner: ME }); if (r.status === 200 && r.json.nets.includes('limited')) return; } catch {} await sleep(200); }
  throw new Error('the runner did not come up');
});
test.after(async () => {
  if (!ON) return;
  for (const o of [ME, OTHER]) await post('stop', { owner: o, wipe: true }).catch(() => {});
  procs.forEach(p => p.kill());
  fs.rmSync(dir, { recursive: true, force: true });
});

function t(name, opts, fn) {
  if (typeof opts === 'function') { fn = opts; opts = {}; }
  const skip = !ON ? 'set SLEUTEL_E2E=1 to run' : SLOW !== !!opts.slow ? (SLOW ? 'not part of the slow run' : 'set SLEUTEL_E2E=slow to run') : opts.skip || false;
  test(name, { skip, timeout: opts.timeout || 120000 }, fn);
}

t('only the holder of the token gets in', async () => {
  assert.strictEqual((await post('status', { owner: ME }, 'wrong-token')).status, 401);
  assert.strictEqual((await post('run', { owner: 'not hex!', session: 'chat-1', command: 'id' })).status, 400);
});

t('the default environment: an ordinary user in a locked-down container without network', async () => {
  const r = await run('id -u; touch /etc/x 2>&1; grep -E "^(CapEff|NoNewPrivs)" /proc/self/status; find / -xdev -perm /6000 -type f 2>/dev/null | wc -l; ls /var/run/docker.sock 2>&1 | wc -l; echo $PATH; curl -s -m 3 http://example.com >/dev/null; echo "curl $?"');
  assert.strictEqual(r.exit, 0); assert.strictEqual(r.env, 'default');
  const l = r.stdout.split('\n');
  assert.strictEqual(l[0], '1000'); assert.match(l[1], /Read-only file system/);
  assert.match(r.stdout, /CapEff:\s+0000000000000000/); assert.match(r.stdout, /NoNewPrivs:\s+1/);
  assert.strictEqual(l[4], '0', 'no setuid programs'); assert.match(r.stdout, /\/home\/sandbox\/\.local\/bin/, 'the PATH of the image survives the login shell');
  assert.match(r.stdout, /curl (6|7)\n/, 'no network');
});

t('a command ends on time, also with something left running in the background', async () => {
  const a = await run('(sleep 60; echo late) & echo started');
  assert.strictEqual(a.stdout, 'started\n'); assert.ok(a.ms < 5000, `took ${a.ms} ms`);
  const b = await run('echo a; sleep 30; echo b', { timeout: 2 });
  assert.strictEqual(b.exit, 124); assert.strictEqual(b.timedOut, true); assert.strictEqual(b.stdout, 'a\n');
  // One that ignores TERM is killed three seconds later, with the exit code of a program killed for its memory.
  const c = await run("trap '' TERM; echo a; sleep 30; echo b", { timeout: 2 });
  assert.deepStrictEqual([c.exit, c.timedOut, c.stdout], [137, true, 'a\n']);
});

// Glued together with spaces and parsed again, the words of the first ran "bash -c cd" (in /workspace), the second was
// a syntax error and the third printed an empty line before "two".
t('a job keeps the words of its command as they were given, and one word is a shell command line', async () => {
  const r = await run(`mkdir -p /workspace/app
{ job start a bash -c "cd /workspace/app && pwd"; job start b python3 -c "print('a b')"; job start c sh -c 'echo one; echo two'; job start d "cd /workspace/app && echo in \\$PWD"; } >/dev/null
for j in a b c d; do job wait $j 20 >/dev/null; echo "$j $?"; cat /tmp/.jobs/$j.log; done`);
  assert.strictEqual(r.stdout, 'a 0\n/workspace/app\nb 0\na b\nc 0\none\ntwo\nd 0\nin /workspace/app\n', r.stderr);
});

t('a command is stopped when the one who asked for it leaves, and jobs stay', async () => {
  await run('job start keep sleep 100');
  const t0 = Date.now();
  await new Promise(resolve => {
    const data = Buffer.from(JSON.stringify({ owner: ME, session: 'chat-1', command: 'sleep 51 & sleep 61; echo late > /tmp/after' }));
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/run', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': data.length, 'x-runner-token': TOKEN } });
    req.on('error', resolve); req.end(data);
    setTimeout(() => req.destroy(), 1500);
  });
  // The next command of this sandbox does not have to wait for the minute the first one would have taken.
  const r = await run('ps -eo args | grep -c "^sleep [56]1"; ls /tmp/after 2>/dev/null | wc -l; job list');
  assert.ok(Date.now() - t0 < 20000, `the sandbox was free again after ${Date.now() - t0} ms`);
  assert.match(r.stdout, /^0\n0\n/, 'the command and what it started are gone: ' + r.stdout);
  assert.match(r.stdout, /job keep: still running/);
  // One that leaves while it waits for its turn is not run at all.
  const slow = run('sleep 4; echo first');
  await sleep(300);
  await new Promise(resolve => {
    const data = Buffer.from(JSON.stringify({ owner: ME, session: 'chat-1', command: 'echo second > /tmp/second' }));
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/run', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': data.length, 'x-runner-token': TOKEN } });
    req.on('error', resolve); req.end(data);
    setTimeout(() => req.destroy(), 500);
  });
  assert.strictEqual((await slow).stdout, 'first\n');
  await sleep(500);
  assert.strictEqual((await run('ls /tmp/second 2>/dev/null | wc -l; job stop keep > /dev/null')).stdout, '0\n');
});

// The API gives up on a request after 110 seconds. A command that waited for another one in its sandbox used to run
// on after that, unseen; now it waits as long as it can still run in full after it, and the page asks again.
t('a command that waits for another one in its sandbox does not wait past the time of a request', async () => {
  const session = 'chat-queue', first = run('sleep 30; echo first', { session });
  await sleep(1500);
  const t0 = Date.now(), second = await post('run', { owner: ME, session, command: 'touch /workspace/second-ran' });
  assert.ok(Date.now() - t0 < 25000, `it waited ${Date.now() - t0} ms`);
  assert.deepStrictEqual([second.status, second.json.setup, second.json.step, second.json.gen], [200, 'running', 'queue', 'none'], JSON.stringify(second.json));
  const t1 = Date.now(), long = await post('run', { owner: ME, session, command: 'touch /workspace/second-ran', timeout: 90 });
  assert.ok(Date.now() - t1 < 3000 && long.json.step === 'queue', 'one that may take 90 seconds does not wait at all');
  const a = await first;
  assert.strictEqual(a.stdout, 'first\n');
  assert.strictEqual((await run('ls /workspace/second-ran 2>/dev/null | wc -l', { session })).stdout, '0\n', 'neither of them ran after the first one');
  await post('stop', { owner: ME, box: a.box });
});

t('files go in and come out, and only for their owner', async () => {
  const r = await run('cat "/workspace/data/note one.txt"; mkdir -p /workspace/out/sub; echo deep > /workspace/out/sub/d.txt', { files: [{ name: '../../etc/note one.txt', b64: Buffer.from('hello\n').toString('base64') }] });
  assert.strictEqual(r.stdout, 'hello\n'); assert.deepStrictEqual(r.files, [{ path: 'sub/d.txt', size: 5 }]);
  assert.strictEqual((await post('file', { owner: ME, box: r.box, path: 'sub/d.txt' })).buf.toString(), 'deep\n');
  assert.strictEqual((await post('file', { owner: ME, session: 'chat-1', path: 'sub/d.txt' })).buf.toString(), 'deep\n', 'an older page names the chat');
  for (const p of ['../../etc/passwd', 'sub/../../../etc/passwd', '', '/etc/passwd']) assert.notStrictEqual((await post('file', { owner: ME, box: r.box, path: p })).status, 200, p);
  assert.strictEqual((await post('file', { owner: OTHER, box: r.box, path: 'sub/d.txt' })).status, 404);
  assert.strictEqual((await post('log', { owner: OTHER, box: r.box })).status, 404);
  await post('stop', { owner: OTHER, box: r.box, wipe: true });
  assert.strictEqual((await run('cat /workspace/out/sub/d.txt')).stdout, 'deep\n', 'someone else cannot remove it');
  // The app leaves files out that it sent before. When the sandbox they went to is gone, it is asked to send them again.
  assert.strictEqual((await run('ls /workspace/data', { gen: r.gen, has: 1 })).stdout, 'note one.txt\n');
  const again = await post('run', { owner: ME, session: 'chat-1', command: 'touch /workspace/ran', gen: 'something-old', has: 1 });
  assert.strictEqual(again.json.resend, true); assert.strictEqual((await run('ls /workspace/ran 2>&1 | wc -l')).stdout.trim(), '1', 'and the command did not run');
});

// A runner of its own, so that the most memory it ever had (VmHWM) is what these files cost. It used to hold every
// body and every file several times over: three downloads of 45 MB at once, or a few commands with 20 MB of files,
// ended it for lack of memory on a server where it may have 256 MB.
t('large files going in and out at the same time do not make the runner big', { timeout: 300000 }, async () => {
  const port = PORT + 2, p = start('runner.js', { PORT: String(port) }), env = { id: 'big' };
  try {
    for (let i = 0; i < 50; i++) { try { if ((await post('status', { owner: ME }, TOKEN, port)).status === 200) break; } catch {} await sleep(200); }
    const made = await run('head -c 47000000 /dev/urandom > /workspace/out/big.bin && sha256sum < /workspace/out/big.bin', { env }, [], port);
    const sum = made.stdout.split(' ')[0];
    const got = await Promise.all([1, 2, 3].map(() => post('file', { owner: ME, box: made.box, path: 'big.bin' }, TOKEN, port)));
    for (const f of got) assert.deepStrictEqual([f.status, f.buf.length, crypto.createHash('sha256').update(f.buf).digest('hex')], [200, 47000000, sum]);
    const b64 = crypto.randomBytes(19e6).toString('base64');
    const sent = await Promise.all([1, 2, 3].map(i => post('run', { owner: ME, session: `chat-big-${i}`, command: 'stat -c %s /workspace/data/in.bin', files: [{ name: 'in.bin', b64 }], env }, TOKEN, port)));
    for (const r of sent) assert.deepStrictEqual([r.status, r.json.stdout], [200, '19000000\n'], JSON.stringify(r.json).slice(0, 300));
    const peak = +/VmHWM:\s+(\d+) kB/.exec(fs.readFileSync(`/proc/${p.pid}/status`, 'utf8'))[1] / 1024;
    assert.ok(peak < 160, `the runner had ${Math.round(peak)} MB at most`);                // it was over 450 MB
  } finally { await post('stop', { owner: ME, env: 'big', wipe: true }, TOKEN, port).catch(() => {}); p.kill(); }
});

t('a sandbox that runs out of processes is cleaned out and works again', async () => {
  await run('echo keep > /workspace/keep; bomb() { bomb | bomb & }; bomb; sleep 2', { timeout: 20 });
  const r = await run('cat /workspace/keep; ps -e --no-headers | wc -l', { timeout: 20 });
  assert.strictEqual(r.swept, true); assert.strictEqual(r.exit, 0); assert.match(r.stdout, /^keep\n\s*\d\n$/);
});

t('too much memory stops the program, not the sandbox', async () => {
  const r = await run('python3 -c "a=[]\nwhile True: a.append(bytearray(50*1024*1024))"; echo "exit $?"', { timeout: 40 });
  assert.match(r.stdout, /exit 137/);
  const alone = await run('python3 -c "a=[]\nwhile True: a.append(bytearray(50*1024*1024))"', { timeout: 40 });
  assert.deepStrictEqual([alone.exit, alone.timedOut], [137, false], 'not a command that ran out of time');
});

t('a full RAM disk says so, and the sandbox can still clean up and hand out files', async () => {
  const session = 'chat-full', a = await run('mkdir -p /workspace/out; echo small > /workspace/out/small.txt; for d in /workspace /home/sandbox /tmp; do dd if=/dev/zero of=$d/fill bs=1M status=none 2>&1 | grep -c "No space left"; done', { session, timeout: 60 });
  assert.deepStrictEqual([a.exit, a.stdout], [0, '1\n1\n1\n'], JSON.stringify(a));
  assert.strictEqual((await post('file', { owner: ME, box: a.box, path: 'small.txt' })).buf.toString(), 'small\n');
  const b = await run('ls /workspace/fill && rm /workspace/fill /home/sandbox/fill /tmp/fill && echo cleaned', { session });
  assert.deepStrictEqual([b.exit, b.stdout, b.up], [0, '/workspace/fill\ncleaned\n', a.up], 'in the same sandbox, without a restart');
});

t('the open network reaches the internet', { skip: OFFLINE && 'offline' }, async () => {
  const r = await run('curl -s -m 10 -o /dev/null -w "%{http_code}" http://example.com', { session: 'chat-open', env: { id: 'open', net: 'open' } });
  assert.strictEqual(r.stdout, '200');
});

t('the limited network reaches the listed hosts and nothing else', { skip: OFFLINE && 'offline' }, async () => {
  const env = { id: 'lim', net: 'limited', hosts: ['example.com'] };
  const r = await run('for u in http://example.com https://example.com http://example.org https://example.org; do curl -s -m 10 -o /dev/null -w "%{http_code} " $u; done; curl -s -m 4 --noproxy "*" http://example.com >/dev/null; echo "direct $?"', { env, timeout: 60 });
  assert.match(r.stdout, /^200 200 403 000 direct (6|7)\n$/);
  assert.deepStrictEqual(r.blocked.sort(), ['example.org:443', 'example.org:80']);
  // The list can change while the sandbox runs, and the command that comes with the change already gets it.
  const r2 = await run('curl -s -m 10 -o /dev/null -w "%{http_code}" http://example.org', { env: { ...env, hosts: ['example.com', 'example.org'] } });
  assert.strictEqual(r2.stdout, '200'); assert.strictEqual(r2.up, r.up, 'without a restart');
});

t('setup runs once, the start script at every start, and a failure is told once', async () => {
  const env = { id: 'scripts', storage: 'disk', diskMb: 256, setup: 'echo once >> /workspace/setups; sleep 1', start: 'echo up >> /workspace/starts', vars: { GREETING: 'hello there' } };
  const a = await run('cat /workspace/setups /workspace/starts; echo $GREETING', { env });
  assert.strictEqual(a.stdout, 'once\nup\nhello there\n');
  const b = await run('cat /workspace/setups /workspace/starts', { env: { ...env, memMb: 400 } });      // a new container, the same workspace
  assert.strictEqual(b.stdout, 'once\nup\nup\n'); assert.notStrictEqual(b.up, a.up); assert.strictEqual(b.gen, a.gen);
  assert.match((await post('log', { owner: ME, box: a.box })).json.log, /Running the start script/);
  const bad = { id: 'badsetup', setup: 'echo trying; ls /nonexistent; echo not reached' };
  const f = await run('echo ran', { env: bad });
  assert.strictEqual(f.setup, 'failed'); assert.strictEqual(f.code, 2); assert.match(f.log, /trying/); assert.doesNotMatch(f.log, /not reached/);
  assert.strictEqual((await run('echo ran', { env: bad })).stdout, 'ran\n', 'after that, commands run so the problem can be looked at');
});

t('commands start in the start folder of the environment, once it is there', async () => {
  const a = await run('pwd', { env: { id: 'wd', workdir: '/workspace/proj/web', setup: 'mkdir -p /workspace/proj/web' } });
  assert.strictEqual(a.stdout, '/workspace/proj/web\n');
  const b = await run('pwd; cd /tmp && pwd', { env: { id: 'wd', workdir: '/workspace/not-there' } });
  assert.strictEqual(b.stdout, '/workspace\n/tmp\n'); assert.strictEqual(b.box, a.box, 'the same sandbox: the folder is not part of what it is made of');
});

t('extra packages are installed once, into an image that sandboxes without network start from', { skip: OFFLINE && 'offline', timeout: 420000 }, async () => {
  await post('stop', { owner: ME, wipe: true });
  // Images from an earlier run would be found and used: start without them. (They are a cache; the runner makes them again.)
  for (const id of new Set(execFileSync('docker', ['images', '-q', '--filter', 'label=sleutel.built=1']).toString().split('\n').filter(Boolean))) { try { execFileSync('docker', ['rmi', '-f', id], { stdio: 'ignore' }); } catch {} }
  const st = (await post('status', { owner: ME })).json;
  assert.ok(st.features.includes('packages') && st.features.includes('workdir')); assert.strictEqual(st.limits.packages, 40);
  // An image with packages on a sandbox image that is gone (it was rebuilt): nothing can ask for it again.
  const image = process.env.SANDBOX_IMAGE || 'sleutel-sandbox', old = 'sleutel-sandbox-built:e2e-old-base', has = ref => { try { execFileSync('docker', ['image', 'inspect', ref], { stdio: 'ignore' }); return true; } catch { return false; } };
  execFileSync('docker', ['rm', '-f', 'sbx-e2e-old'], { stdio: 'ignore' });
  execFileSync('docker', ['create', '--name', 'sbx-e2e-old', image, 'true'], { stdio: 'ignore' });
  execFileSync('docker', ['commit', '--change', 'LABEL sleutel.built=1', '--change', 'LABEL sleutel.base=sha256:' + '0'.repeat(64), '--change', 'LABEL sleutel.sandbox.image=', 'sbx-e2e-old', old], { stdio: 'ignore' });
  execFileSync('docker', ['rm', '-f', 'sbx-e2e-old'], { stdio: 'ignore' });
  assert.ok(has(old));
  const env = { id: 'pkgs', net: 'none', apt: ['cowsay'], pip: ['humanize==4.9.0'], npm: ['cowsay@1.6.0'] }, waited = [];
  const look = 'id -u; /usr/games/cowsay moo | sed -n 2p; python3 -c "import humanize; print(humanize.intcomma(1234567))"; command -v cowsay; find / -xdev -type f -perm /6000 2>/dev/null | wc -l; curl -s -m 3 https://example.com > /dev/null || echo no-network';
  const a = await run(look, { env }, waited);
  assert.notStrictEqual(a.setup, 'failed', 'the software could not be installed: ' + a.log);
  assert.ok(waited.includes('image'), 'the first command waits until the software is installed');
  assert.ok(!has(old), 'the image on a base that is gone was removed');
  assert.strictEqual(a.stdout, '1000\n< moo >\n1,234,567\n/usr/local/bin/cowsay\n0\nno-network\n', a.stdout + a.stderr);
  // The same list, in another order, for somebody else: the image is there already.
  const again = [], b = await post('run', { owner: OTHER, session: 'chat-9', command: '/usr/games/cowsay moo | sed -n 2p', env: { id: 'other', apt: ['cowsay'], npm: ['cowsay@1.6.0'], pip: ['humanize==4.9.0'] } });
  assert.strictEqual(b.json.stdout, '< moo >\n', JSON.stringify(b.json).slice(0, 300));
  // The default environment is still the plain image.
  assert.match((await run('ls /usr/games/cowsay 2>&1', {})).stdout, /No such file/);
  // What cannot be installed is told, with the log, and not tried again at every command.
  const bad = { id: 'nope', apt: ['zz-no-such-package-zz'] };
  let f; for (let i = 0; i < 120; i++) { f = (await post('run', { owner: ME, session: 'chat-1', command: 'true', env: bad })).json; if (f.setup !== 'running') break; await sleep(1000); }
  assert.strictEqual(f.setup, 'failed'); assert.strictEqual(f.step, 'image'); assert.match(f.log, /Unable to locate package zz-no-such-package-zz/);
  const t0 = Date.now(), g = (await post('run', { owner: ME, session: 'chat-1', command: 'true', env: bad })).json;
  assert.strictEqual(g.setup, 'failed'); assert.ok(Date.now() - t0 < 1500, 'the failure is remembered for a while');
  const refused = await post('run', { owner: ME, session: 'chat-1', command: 'true', env: { id: 'x', apt: ['cowsay; id'] } });
  assert.strictEqual(refused.status, 400);
  // How much memory a sandbox holds is part of the detailed status.
  const used = (await post('status', { owner: ME, detail: true })).json.sandboxes.find(x => x.box === a.box);
  assert.ok(used.usedMemMb >= 0 && used.usedMemMb < used.memMb, JSON.stringify(used));
});

t('a shared environment is one sandbox for all chats, with a workspace that stays', async () => {
  await post('stop', { owner: ME });                                     // make room: at most 3 sandboxes per person
  const env = { id: 'proj', scope: 'shared', diskMb: 256 };
  const a = await run('echo from-1 > /workspace/who; touch "$TMPDIR/left"', { env, session: 'chat-1' });
  const b = await run('cat /workspace/who', { env, session: 'chat-2' });
  assert.strictEqual(b.stdout, 'from-1\n'); assert.strictEqual(a.box, b.box);
  const o = await post('run', { owner: OTHER, session: 'chat-1', command: 'ls /workspace/who 2>&1 | wc -l; echo other > /workspace/mine', env });
  assert.notStrictEqual(o.json.box, a.box, 'but never shared between people');
  await post('stop', { owner: ME, box: a.box });                          // removes the container, keeps the workspace
  const st = (await post('status', { owner: ME })).json.sandboxes.find(x => x.box === a.box);
  assert.strictEqual(st.state, 'stored');
  const c = await run('cat /workspace/who; ls "$TMPDIR" | wc -l', { env, session: 'chat-3' });
  assert.strictEqual(c.stdout, 'from-1\n0\n', 'the workspace stays, temporary files go with the container'); assert.strictEqual(c.gen, a.gen); assert.notStrictEqual(c.up, a.up);
  await post('stop', { owner: ME, env: 'proj', wipe: true });             // a reset
  const d = await run('ls /workspace/who 2>&1 | wc -l', { env, session: 'chat-1' });
  assert.notStrictEqual(d.gen, a.gen, 'a new workspace');
});

// A command may put a file where the folders for files in and out were (rmdir out; make > out). The workspace used to
// be unusable from the next start of its container on: every command answered 'The sandbox could not be prepared.'
t('a workspace in which a file stands in the way of data or out still starts, and the answers say what is wrong', async () => {
  const env = { id: 'inway', scope: 'shared', diskMb: 256 }, files = [{ name: 'f.txt', b64: Buffer.from('in\n').toString('base64') }];
  const DATA = 'The files that came along with this command could not be put in /workspace/data: a file of that name is in the way of the folder. Move that file away; the files come along again with the next command.';
  const OUT = 'Files left in /workspace/out cannot be offered for download: a file of that name is in the way of the folder. Move that file away and make the folder again.';
  const a = await run('rmdir /workspace/out /workspace/data && echo log > /workspace/out && echo x > /workspace/data && echo done', { env });
  assert.deepStrictEqual([a.stdout, a.notes], ['done\n', [OUT]]);
  await post('stop', { owner: ME, box: a.box });                          // the container goes, the workspace stays
  const b = await run('cat /workspace/out', { env, files });
  assert.deepStrictEqual([b.stdout, b.filesIn, b.notes], ['log\n', false, [DATA, OUT]], JSON.stringify(b));
  assert.notStrictEqual(b.up, a.up, 'in a new container');
  // The files were tried before this command ran; with the next one they come along again (the app does that).
  assert.strictEqual((await run('rm /workspace/out /workspace/data && mkdir /workspace/out && echo cleared', { env, files })).stdout, 'cleared\n');
  const c = await run('cat /workspace/data/f.txt && cp /workspace/data/f.txt /workspace/out/', { env, files });
  assert.deepStrictEqual([c.stdout, c.filesIn, c.notes, c.files], ['in\n', undefined, undefined, [{ path: 'f.txt', size: 3 }]], 'a folder data that is gone is made again: ' + JSON.stringify(c));
  await post('stop', { owner: ME, env: 'inway', wipe: true });
});

t('the disk limit stops what goes over it, and leaves room to clean up', async () => {
  const env = { id: 'quota', storage: 'disk', diskMb: 256 };
  // Temporary files are on disk too, in a real folder with a short name, and count towards the limit.
  const a = await run('dd if=/dev/zero of=/workspace/a bs=1M count=100 status=none; dd if=/dev/zero of="$(mktemp)" bs=1M count=50 status=none; echo "$TMPDIR $(readlink -f "$TMPDIR") ok"', { env });
  assert.strictEqual(a.stdout, '/var/tmp /var/tmp ok\n'); assert.ok(a.disk.usedMb >= 150 && a.disk.usedMb < 200, JSON.stringify(a.disk)); assert.strictEqual(a.disk.quotaMb, 256);
  const b = await run('for i in $(seq 1 60); do dd if=/dev/zero of=/workspace/b$i bs=1M count=50 status=none; sleep 0.3; done; echo finished', { env, timeout: 60 });
  assert.strictEqual(b.disk.killed, 'quota'); assert.doesNotMatch(b.stdout, /finished/); assert.ok(b.disk.usedMb < 1200, 'stopped soon: ' + JSON.stringify(b.disk));
  const c = await run('rm -f /workspace/b* /var/tmp/tmp.*; echo cleaned', { env });
  assert.strictEqual(c.stdout, 'cleaned\n'); assert.notStrictEqual(c.up, b.up, 'it was restarted'); assert.strictEqual(c.gen, a.gen, 'with its files');
  assert.ok(!c.disk.killed && c.disk.usedMb < 256);
});

t('the disk limit holds when the workspace hides what it holds from du', async () => {
  const env = { id: 'hide', storage: 'disk', diskMb: 256 };
  // A du of the user's own, first on the PATH of the image.
  const a = await run(`mkdir -p ~/.local/bin; printf '#!/bin/sh\\necho "1\\t/workspace"\\n' > ~/.local/bin/du; chmod +x ~/.local/bin/du; du; for i in 1 2 3; do dd if=/dev/zero of=/workspace/f$i bs=1M count=150 status=none; sleep 1; done; echo finished`, { env, timeout: 60 });
  assert.match(a.stdout, /^1\t\/workspace\n/, 'the user still gets the du of the user'); assert.strictEqual(a.disk.killed, 'quota'); assert.doesNotMatch(a.stdout, /finished/);
  assert.strictEqual((await run('rm -f /workspace/f* ~/.local/bin/du; echo cleaned', { env })).stdout, 'cleaned\n');
  // A folder that the sandbox user may not read, closed again and again while it fills up.
  const b = await run('mkdir /workspace/h; for i in 1 2 3; do dd if=/dev/zero of=/workspace/h/f$i bs=1M count=150 status=none; chmod 000 /workspace/h; sleep 1; chmod 700 /workspace/h; done; chmod 000 /workspace/h; sleep 3; echo finished', { env, timeout: 60 });
  assert.strictEqual(b.disk.killed, 'quota', JSON.stringify(b)); assert.doesNotMatch(b.stdout, /finished/);
  // Before the next command the folder is made readable again, so that it is measured and can be cleaned up.
  const c = await run('ls -ld /workspace/h | cut -c1-10; chmod u+w /workspace/h && rm -r /workspace/h && echo cleaned', { env });
  assert.strictEqual(c.stdout, 'dr-x------\ncleaned\n'); assert.ok(c.disk.usedMb < 256, JSON.stringify(c.disk));
  await post('stop', { owner: ME, env: 'hide', wipe: true });
});

t('when the disk of the server is nearly full, files a program deleted but keeps open do not get past the watch', async () => {
  // A runner of its own for which this disk is nearly full: it wants 400 MB more free than there is.
  const st = fs.statfsSync(probe), free = Math.floor(st.bavail * st.bsize / 1048576), port = PORT + 1;
  const p = start('runner.js', { PORT: String(port), MIN_FREE_MB: String(free - 400) });
  try {
    for (let i = 0; i < 50; i++) { try { if ((await post('status', { owner: ME }, TOKEN, port)).status === 200) break; } catch {} await sleep(200); }
    const env = { id: 'floor', storage: 'disk', diskMb: 256 };
    const r = await run(`job start hog 'exec 3>/workspace/a 4>/workspace/b 5>/workspace/c; rm /workspace/a /workspace/b /workspace/c; for f in 3 4 5; do dd if=/dev/zero bs=1M count=200 status=none >&$f; done; sleep 600'; sleep 15; echo finished`, { env, timeout: 30 }, [], port);
    assert.strictEqual(r.disk.killed, 'server', JSON.stringify(r)); assert.doesNotMatch(r.stdout, /finished/); assert.ok(r.disk.usedMb < 10, 'du saw nothing: ' + JSON.stringify(r.disk));
    const after = await run('job list', { env }, [], port);
    assert.match(after.stdout, /No jobs/, 'what held the files is gone, and the room with it: ' + JSON.stringify(after));
  } finally { await post('stop', { owner: ME, env: 'floor', wipe: true }, TOKEN, port).catch(() => {}); p.kill(); }
});

t('at most three sandboxes per person: the one unused longest makes room', async () => {
  await post('stop', { owner: ME, wipe: true });
  for (const s of ['chat-a', 'chat-b', 'chat-c']) { await run('echo hi > /workspace/f', { session: s }); await sleep(30); }
  await run('true', { session: 'chat-a' });                               // a is in use again, so b is the oldest now
  await run('true', { session: 'chat-d' });
  const have = (await post('status', { owner: ME })).json.sandboxes;
  assert.strictEqual(have.length, 3);
  assert.strictEqual((await run('cat /workspace/f', { session: 'chat-a' })).stdout, 'hi\n', 'a was kept');
});

t('the first commands of eight chats at the same moment make no more than three sandboxes', async () => {
  await post('stop', { owner: ME, wipe: true });
  const answers = await Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(i => post('run', { owner: ME, session: `chat-at-once-${i}`, command: 'echo hi' })));
  const have = (await post('status', { owner: ME })).json.sandboxes;
  assert.ok(have.length <= 3, JSON.stringify(have));
  for (const a of answers) assert.ok(a.status === 200 || (a.status === 429 && /All 3 of your sandboxes are running a command/.test(a.json.error)), JSON.stringify(a.json));
  await post('stop', { owner: ME, wipe: true });
});

// The runner looks once a minute; in this run a sandbox counts as unused after 12 seconds.
t('sandboxes that are not used are removed', { slow: true, timeout: 240000 }, async () => {
  // A chat whose container is gone (Docker lost it, or making it again failed) gets it back at its next command. Its
  // workspace on disk waits for that as long as its environment allows: ten minutes here.
  const waits = { id: 'waits', storage: 'disk', diskMb: 256, idleMin: 10 };
  const w = await run('echo mine > /workspace/work.txt', { session: 'chat-waits', env: waits });
  execFileSync('docker', ['rm', '-f', '-v', w.box], { stdio: 'ignore' });          // -v: its volume for temporary files, not the workspace
  await run('job start work sleep 100', { session: 'chat-busy' });
  await run('true', { session: 'chat-idle' });
  await run('echo x > /workspace/kept', { session: 'chat-1', env: { id: 'keeps', scope: 'shared', diskMb: 256 } });
  await sleep(75000);
  let have = (await post('status', { owner: ME })).json.sandboxes;
  assert.strictEqual(have.filter(x => x.env === 'default').length, 1, 'the idle one is gone, the one with a running job is still there: ' + JSON.stringify(have));
  assert.strictEqual(have.find(x => x.env === 'keeps').state, 'stored', 'a shared workspace stays, without its container');
  assert.strictEqual((have.find(x => x.env === 'waits') || {}).state, 'stored', 'the workspace of a chat waits for its container');
  await sleep(90000);
  have = (await post('status', { owner: ME })).json.sandboxes;
  assert.strictEqual(have.filter(x => x.env === 'default').length, 0, 'and when the job has ended, that one goes too');
  assert.strictEqual((await run('cat /workspace/kept', { session: 'chat-9', env: { id: 'keeps', scope: 'shared', diskMb: 256 } })).stdout, 'x\n', 'the workspace comes back with its files');
  assert.strictEqual((await run('cat /workspace/work.txt', { session: 'chat-waits', env: waits })).stdout, 'mine\n', 'and so does the one of the chat');
});
