'use strict';
// The folder the runner shares with the egress proxy (lib/egressdir.js): whether the proxy runs, the list of
// hosts a sandbox may reach, what the proxy refused, and removing the folder of a sandbox that is gone. In a real
// folder that only lives as long as the test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const createEgressDir = require('../../lib/egressdir');
const { fakeClock, tempDir } = require('./fakes');

const BOX = 'sbx-0123456789abcdef0123';
// The shared folder is two folders deep in the folder of the test, so that a part that went wrong and removed
// something above it could still not reach anything outside this test. r.proxy(n): what the proxy does during the
// n-th wait of the runner (nothing, unless a test says so).
function setup(t, { EGRESS_HOST = '/srv/sleutel/egress', missing = false } = {}) {
  const clock = fakeClock(), server = path.join(tempDir(t), 'var', 'server'), dir = path.join(server, missing ? 'not-there' : 'egress'), waits = [];
  fs.mkdirSync(server, { recursive: true }); if (!missing) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(server, 'not-ours'), 'x');
  const sleep = async ms => { waits.push(ms); clock.tick(ms); r.proxy(waits.length); };
  const r = { clock, server, dir, waits, proxy: () => {}, ...createEgressDir({ EGRESS_DIR: dir, EGRESS_HOST, clock, sleep }) };
  return r;
}
// The proxy says it is alive by touching a file: this puts that moment so many ms before the clock.
const alive = (r, ago) => { const f = path.join(r.dir, '.alive'); fs.writeFileSync(f, ''); const at = (r.clock() - ago) / 1000; fs.utimesSync(f, at, at); };

test('the proxy counts as running when it gave a sign of life in the last fifteen seconds', t => {
  const r = setup(t);
  assert.equal(r.up(), false, 'no sign at all');
  alive(r, 14000); assert.equal(r.up(), true);
  alive(r, 15000); assert.equal(r.up(), false);
  alive(r, 0); r.clock.tick(14999); assert.equal(r.up(), true);
  r.clock.tick(1); assert.equal(r.up(), false);
});

test('a server without the limited network: never running, whatever is in the folder', t => {
  const r = setup(t, { EGRESS_HOST: '' });
  alive(r, 0);
  assert.deepEqual([r.installed, r.up()], [false, false]);
  assert.equal(setup(t).installed, true);
});

test('the folder of a sandbox as the server itself sees it', t => {
  assert.equal(setup(t).hostPath(BOX), `/srv/sleutel/egress/${BOX}`);
});

test('the list of hosts of a sandbox is written to a file of its own that the proxy can read', t => {
  const r = setup(t), file = path.join(r.dir, BOX, 'policy.json'), mask = process.umask();
  r.writePolicy(BOX, { id: 'web', hosts: ['example.com', '*.pypi.org'], vars: ['SECRET=1'] });
  assert.equal(fs.readFileSync(file, 'utf8'), '{"hosts":["example.com","*.pypi.org"]}', 'only the hosts: nothing else of the environment');
  assert.deepEqual([fs.statSync(path.dirname(file)).mode & 0o777, fs.statSync(file).mode & 0o777], [0o755 & ~mask, 0o644 & ~mask]);
  assert.deepEqual(fs.readdirSync(path.join(r.dir, BOX)), ['policy.json'], 'nothing half-written stays behind');
});

test('a list that did not change is not written again; one that changed replaces the file in one go', async t => {
  const r = setup(t), file = path.join(r.dir, BOX, 'policy.json');
  await r.writePolicy(BOX, { hosts: ['example.com'] });
  const first = fs.statSync(file).ino;
  await r.writePolicy(BOX, { hosts: ['example.com'] });
  assert.equal(fs.statSync(file).ino, first, 'the same file');
  await r.writePolicy(BOX, { hosts: ['example.com', 'example.org'] });
  assert.notEqual(fs.statSync(file).ino, first, 'a new file took its place');
  assert.equal(fs.readFileSync(file, 'utf8'), '{"hosts":["example.com","example.org"]}');
});

// The proxy looks twice a second. Without the wait, the command that came with the new list was refused once more.
test('after a change of the list, the command waits until the proxy says that it took the new list over', async t => {
  const r = setup(t), applied = path.join(r.dir, BOX, 'applied'), next = '{"hosts":["example.com","example.org"]}';
  await r.writePolicy(BOX, { hosts: ['example.com'] });
  assert.deepEqual(r.waits, [], 'a new sandbox does not wait here: preparing it waits until the proxy opened its socket');
  fs.writeFileSync(applied, '{"hosts":["example.com"]}');
  await r.writePolicy(BOX, { hosts: ['example.com'] });
  assert.deepEqual(r.waits, [], 'nothing changed');
  r.proxy = n => { if (n === 3) fs.writeFileSync(applied, next); };
  await r.writePolicy(BOX, { hosts: ['example.com', 'example.org'] });
  assert.deepEqual(r.waits, [50, 50, 50]);
});

test('a proxy that does not take a changed list over holds the command up for two seconds at most', async t => {
  const r = setup(t);
  await r.writePolicy(BOX, { hosts: ['example.com'] });
  await r.writePolicy(BOX, { hosts: ['example.org'] });
  assert.equal(r.waits.reduce((a, b) => a + b, 0), 2000);
});

test('what the proxy refused since a moment: every host once, in the order they were first refused, at most twenty', t => {
  const r = setup(t), log = path.join(r.dir, BOX, 'blocked.log');
  assert.deepEqual(r.blockedSince(BOX, 0), [], 'the proxy wrote nothing yet');
  fs.mkdirSync(path.dirname(log));
  fs.writeFileSync(log, '1000 early.example\n2000 evil.example\n2500 tracker.example\n3000 evil.example\n\nnot a line\n4000\n');
  assert.deepEqual(r.blockedSince(BOX, 2000), ['evil.example', 'tracker.example']);
  assert.deepEqual(r.blockedSince(BOX, 2001), ['tracker.example', 'evil.example']);
  assert.deepEqual(r.blockedSince(BOX, 5000), []);
  fs.writeFileSync(log, Array.from({ length: 30 }, (x, i) => `${3000 + i} host${i}.example`).join('\n') + '\n');
  assert.deepEqual(r.blockedSince(BOX, 0), Array.from({ length: 20 }, (x, i) => `host${i}.example`));
});

test('the folder of a sandbox that is gone is removed with everything in it', t => {
  const r = setup(t);
  r.writePolicy(BOX, { hosts: [] }); fs.writeFileSync(path.join(r.dir, BOX, 'blocked.log'), '1 x\n');
  r.remove(BOX);
  assert.equal(fs.existsSync(path.join(r.dir, BOX)), false);
  r.remove(BOX);                                                       // already gone: fine
});

test('nothing but the folder of a sandbox is ever removed', t => {
  const r = setup(t);
  alive(r, 0); fs.mkdirSync(path.join(r.dir, 'keep')); fs.writeFileSync(path.join(r.dir, 'keep', 'file'), 'x');
  for (const name of ['.alive', 'keep', '.', '..', '', '../egress', '../not-ours', BOX + '/../keep', 'sbx-short', undefined]) r.remove(name);
  assert.deepEqual(fs.readdirSync(r.dir).sort(), ['.alive', 'keep']);
  assert.equal(fs.readFileSync(path.join(r.dir, 'keep', 'file'), 'utf8'), 'x');
  assert.deepEqual(fs.readdirSync(r.server).sort(), ['egress', 'not-ours'], 'and nothing next to the folder');
});

test('what is in the folder, for the clean-up; nothing when the folder is not there', t => {
  const r = setup(t);
  alive(r, 0); r.writePolicy(BOX, { hosts: [] });
  assert.deepEqual(r.names().sort(), ['.alive', BOX]);
  const none = setup(t, { missing: true });
  assert.deepEqual([none.names(), none.up(), none.blockedSince(BOX, 0)], [[], false, []]);
  none.remove(BOX);
});
