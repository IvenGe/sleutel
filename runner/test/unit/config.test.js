'use strict';
// The settings of the runner (lib/config.js): every variable under its own name, what each one is when it is not
// set, and the few settings that follow from another one.
const test = require('node:test');
const assert = require('node:assert/strict');
const readConfig = require('../../lib/config');

// A server on which nothing is set.
const DEFAULTS = { PORT: 8790, SOCK: '/var/run/docker.sock', TOKEN: '', IMAGE: 'sleutel-sandbox', NET: 'sleutel_sandbox', ALLOW_OPEN: true, EGRESS_DIR: '/egress', EGRESS_HOST: '',
  IDLE_MIN: 60, MAX_IDLE: 720, MAX_PER_USER: 3, MEM: 1024, CPUS: 1, MAX_CPUS: 2, MAX_PIDS: 1024, MAX_MEM: null, TOTAL_MEM: null, MAX_DISK: 10240, MAX_USER_DISK: 30720,
  MAX_STORED: 8, MIN_FREE: 5120, PROBE: '/probe', SETUP_MAX_MIN: 30, JOB_MAX_MIN: 120, MAX_BUILT: 12, BUILD_MAX_MIN: 20, BUILT_KEEP_DAYS: 30, DOCKER_MS: 60000 };
// Every variable the runner listens to, with a value that is not its default, and the setting it becomes.
const VARIABLES = [['PORT', '9001', 'PORT', 9001], ['DOCKER_SOCK', '/run/other.sock', 'SOCK', '/run/other.sock'], ['RUNNER_TOKEN', 'secret', 'TOKEN', 'secret'],
  ['SANDBOX_IMAGE', 'ghcr.io/acme/box:2', 'IMAGE', 'ghcr.io/acme/box:2'], ['SANDBOX_NETWORK', 'boxes', 'NET', 'boxes'], ['ALLOW_OPEN_NET', '0', 'ALLOW_OPEN', false],
  ['EGRESS_DIR', '/run/egress', 'EGRESS_DIR', '/run/egress'], ['EGRESS_HOST_DIR', '/srv/egress', 'EGRESS_HOST', '/srv/egress'], ['IDLE_MIN', '15', 'IDLE_MIN', 15],
  ['MAX_IDLE_MIN', '90', 'MAX_IDLE', 90], ['MAX_PER_USER', '5', 'MAX_PER_USER', 5], ['SANDBOX_MEM_MB', '768', 'MEM', 768], ['SANDBOX_CPUS', '0.5', 'CPUS', 0.5],
  ['MAX_CPUS', '4', 'MAX_CPUS', 4], ['MAX_PIDS', '512', 'MAX_PIDS', 512], ['MAX_MEM_MB', '2048', 'MAX_MEM', 2048], ['TOTAL_MEM_MB', '6000', 'TOTAL_MEM', 6000],
  ['MAX_DISK_MB', '2048', 'MAX_DISK', 2048], ['MAX_USER_DISK_MB', '5000', 'MAX_USER_DISK', 5000], ['MAX_WORKSPACES', '2', 'MAX_STORED', 2], ['MIN_FREE_MB', '100', 'MIN_FREE', 100],
  ['DISK_PROBE', '/var/lib/docker', 'PROBE', '/var/lib/docker'], ['SETUP_MAX_MIN', '10', 'SETUP_MAX_MIN', 10], ['JOB_MAX_MIN', '45', 'JOB_MAX_MIN', 45],
  ['MAX_BUILT_IMAGES', '0', 'MAX_BUILT', 0], ['BUILD_MAX_MIN', '5', 'BUILD_MAX_MIN', 5], ['BUILT_KEEP_DAYS', '7', 'BUILT_KEEP_DAYS', 7],
  ['DOCKER_TIMEOUT_S', '90', 'DOCKER_MS', 90000]];

test('a server on which nothing is set', () => {
  assert.deepEqual(readConfig({}), DEFAULTS);
});

test('every setting has a variable of its own, and no variable changes another setting', () => {
  assert.deepEqual(VARIABLES.map(v => v[2]).sort(), Object.keys(DEFAULTS).sort(), 'the list above names every setting once');
  for (const [name, value, setting, becomes] of VARIABLES) {
    const follows = { MAX_DISK_MB: { MAX_USER_DISK: 6144 } }[name] || {};          // three times the limit of one sandbox
    assert.deepEqual(readConfig({ [name]: value }), { ...DEFAULTS, [setting]: becomes, ...follows }, name);
  }
});

test('all of them together', () => {
  const all = readConfig(Object.fromEntries(VARIABLES.map(([name, value]) => [name, value])));
  assert.deepEqual(all, Object.fromEntries(VARIABLES.map(v => [v[2], v[3]]).sort((a, b) => Object.keys(DEFAULTS).indexOf(a[0]) - Object.keys(DEFAULTS).indexOf(b[0]))));
});

test('a number that is empty or cannot be read is the default; zero and numbers below it are taken as they are', () => {
  for (const value of ['', 'many', '12 MB', 'Infinity', 'NaN']) assert.equal(readConfig({ MAX_PIDS: value }).MAX_PIDS, 1024, value);
  for (const [value, n] of [['0', 0], ['-1', -1], ['2.5', 2.5], [' 300 ', 300], ['1e3', 1000]]) assert.equal(readConfig({ MAX_PIDS: value }).MAX_PIDS, n, value);
  assert.deepEqual([readConfig({ MAX_MEM_MB: '' }).MAX_MEM, readConfig({ MAX_MEM_MB: '0' }).MAX_MEM, readConfig({ TOTAL_MEM_MB: 'x' }).TOTAL_MEM], [null, 0, null]);
});

test('a text that is empty is the default', () => {
  const c = readConfig({ DOCKER_SOCK: '', RUNNER_TOKEN: '', SANDBOX_IMAGE: '', SANDBOX_NETWORK: '', EGRESS_DIR: '', EGRESS_HOST_DIR: '', DISK_PROBE: '' });
  assert.deepEqual(c, DEFAULTS);
});

// How long a call to Docker may go without an answer (lib/docker.js), in seconds: a minute unless the server says
// otherwise, and never less than five seconds; nothing, zero or what cannot be read is the minute.
test('a call to Docker waits a minute for an answer, or what the server says, but never less than five seconds', () => {
  for (const value of [undefined, '', '0', '-3', 'many', 'Infinity']) assert.equal(readConfig({ DOCKER_TIMEOUT_S: value }).DOCKER_MS, 60000, String(value));
  for (const [value, ms] of [['3', 5000], ['5', 5000], ['30', 30000], ['600', 600000], ['7.5', 7500]]) assert.equal(readConfig({ DOCKER_TIMEOUT_S: value }).DOCKER_MS, ms, value);
});

// A timer of Node holds at most about 24.8 days: a longer limit would print a warning at every call to Docker and be cut
// to a millisecond. No call needs more than a day.
test('a call to Docker waits at most a day, however long the server says', () => {
  for (const [value, ms] of [['86400', 86400000], ['86401', 86400000], ['3000000', 86400000], ['1e12', 86400000]]) assert.equal(readConfig({ DOCKER_TIMEOUT_S: value }).DOCKER_MS, ms, value);
});

test('the open network is only off when the server says 0', () => {
  for (const value of ['1', '', 'no', 'false', 'off']) assert.equal(readConfig({ ALLOW_OPEN_NET: value }).ALLOW_OPEN, true, value);
  assert.equal(readConfig({ ALLOW_OPEN_NET: '0' }).ALLOW_OPEN, false);
});

test('the most an environment may ask for is never less than what a sandbox gets by default', () => {
  assert.deepEqual([readConfig({ IDLE_MIN: '1000' }).MAX_IDLE, readConfig({ IDLE_MIN: '1000', MAX_IDLE_MIN: '90' }).MAX_IDLE, readConfig({ IDLE_MIN: '30', MAX_IDLE_MIN: '90' }).MAX_IDLE], [1000, 1000, 90]);
  assert.deepEqual([readConfig({ SANDBOX_CPUS: '3' }).MAX_CPUS, readConfig({ SANDBOX_CPUS: '3', MAX_CPUS: '2' }).MAX_CPUS, readConfig({ SANDBOX_CPUS: '3', MAX_CPUS: '8' }).MAX_CPUS], [3, 3, 8]);
});

test('what a user may store follows the limit of one sandbox, unless the server says otherwise', () => {
  assert.equal(readConfig({ MAX_DISK_MB: '0' }).MAX_USER_DISK, 0);
  assert.equal(readConfig({ MAX_DISK_MB: '4096', MAX_USER_DISK_MB: '4096' }).MAX_USER_DISK, 4096);
});

test('only the variables that are handed in are read', () => {
  const before = process.env.MAX_PIDS; process.env.MAX_PIDS = '7';
  try { assert.equal(readConfig({}).MAX_PIDS, 1024); } finally { if (before === undefined) delete process.env.MAX_PIDS; else process.env.MAX_PIDS = before; }
});
