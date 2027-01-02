'use strict';
// What the server spent on models for a user (lib/spend.js): the ledger per day and model, what is and is not
// written down, how far it goes back, and the two routes, on records kept in memory.
const test = require('node:test');
const assert = require('node:assert/strict');
const createSpend = require('../../lib/spend');
const { fakeFiles, fakeAccount, call } = require('./fakes');

const ANN = '/users/ann';
function setup(more = {}) {
  const files = fakeFiles(), spend = createSpend({ files, ...more });
  return { files, spend, account: () => fakeAccount(files, ANN), kept: () => files.disk.get(ANN + '/spend.json') };
}
const answer = (more = {}) => ({ day: '2026-03-27', provider: 'anthropic', model: 'claude-sonnet-5', usage: { in: 10, out: 5 }, ...more });

test('an answer is added to the day and the model it belongs to, in the form the page keeps its own count in', () => {
  const { spend, kept } = setup();
  spend.add(ANN, answer());
  assert.deepEqual(kept(), { days: { '2026-03-27': { 'anthropic::claude-sonnet-5': { in: 10, out: 5, n: 1 } } }, siteDays: {} });
  spend.add(ANN, answer({ usage: { in: 100, out: 50 } }));
  spend.add(ANN, answer({ provider: 'openai', model: 'gpt-6-sol', usage: { in: 1, out: 2 } }));
  spend.add(ANN, answer({ day: '2026-03-28', usage: { in: 7, out: 0 } }));
  assert.deepEqual(spend.read(ANN), { siteDays: {}, days: {
    '2026-03-27': { 'anthropic::claude-sonnet-5': { in: 110, out: 55, n: 2 }, 'openai::gpt-6-sol': { in: 1, out: 2, n: 1 } },
    '2026-03-28': { 'anthropic::claude-sonnet-5': { in: 7, out: 0, n: 1 } } } });
});

test('what the key of the site paid is kept apart from what the user paid', () => {
  const { spend } = setup();
  spend.add(ANN, answer({ site: true })); spend.add(ANN, answer()); spend.add(ANN, answer({ site: true }));
  assert.deepEqual(spend.read(ANN), { days: { '2026-03-27': { 'anthropic::claude-sonnet-5': { in: 10, out: 5, n: 1 } } }, siteDays: { '2026-03-27': { 'anthropic::claude-sonnet-5': { in: 20, out: 10, n: 2 } } } });
});

test('each user has a ledger of their own', () => {
  const { spend } = setup();
  spend.add(ANN, answer()); spend.add('/users/bob', answer({ usage: { in: 1, out: 1 } }));
  assert.equal(spend.read(ANN).days['2026-03-27']['anthropic::claude-sonnet-5'].in, 10); assert.equal(spend.read('/users/bob').days['2026-03-27']['anthropic::claude-sonnet-5'].in, 1);
  assert.deepEqual(spend.read('/users/nobody'), { days: {}, siteDays: {} });
});

test('an answer without a count of tokens, a day or a service is not written down', () => {
  const { spend, files } = setup();
  for (const odd of [{ usage: undefined }, { usage: null }, { usage: {} }, { usage: { in: 0, out: 0 } }, { usage: { in: 'many', out: NaN } }, { usage: { in: -5, out: -1 } }, { day: 'today' }, { day: 20260327 }, { day: undefined }, { day: '2026-3-27' }, { provider: '' }, { provider: undefined }])
    spend.add(ANN, answer(odd));
  assert.equal(files.disk.size, 0);
  spend.add(ANN, answer({ model: '', usage: { in: 2.6, out: -3 } }));      // a model without a name is written as "?", like on the page; only what counts is counted
  assert.deepEqual(spend.read(ANN).days, { '2026-03-27': { 'anthropic::?': { in: 3, out: 0, n: 1 } } });
});

test('the ledger goes back 400 days; older days are dropped when an answer is added', () => {
  const { spend } = setup({ keepDays: 3 });
  for (const day of ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04']) spend.add(ANN, answer({ day }));
  spend.add(ANN, answer({ day: '2026-02-01', site: true }));                // the two lists are kept apart here too
  assert.deepEqual(Object.keys(spend.read(ANN).days), ['2026-03-02', '2026-03-03', '2026-03-04']); assert.deepEqual(Object.keys(spend.read(ANN).siteDays), ['2026-02-01']);
  const all = setup();
  for (let n = 0; n < 405; n++) all.spend.add(ANN, answer({ day: new Date(Date.UTC(2025, 0, 1 + n)).toISOString().slice(0, 10) }));
  const days = Object.keys(all.spend.read(ANN).days);
  assert.equal(days.length, 400); assert.equal(days[0], '2025-01-06'); assert.equal(days[399], '2026-02-09');
});

test('a ledger that is damaged is read as far as it goes, and the next answer is still added', () => {
  for (const kept of [null, 'text', [], { days: 'none' }, { days: [], siteDays: 7 }, { days: { '2026-03-27': 'x' } }, { days: { '2026-03-27': { 'anthropic::claude-sonnet-5': 'x' } } }, { days: { '2026-03-27': { 'anthropic::claude-sonnet-5': { in: 'a', out: null } } } }]) {
    const { spend, files } = setup();
    files.disk.set(ANN + '/spend.json', kept);
    assert.doesNotThrow(() => spend.read(ANN), JSON.stringify(kept));
    spend.add(ANN, answer());
    assert.deepEqual(spend.read(ANN).days['2026-03-27']['anthropic::claude-sonnet-5'], { in: 10, out: 5, n: 1 }, JSON.stringify(kept));
  }
});

test('GET /spend gives the ledger of the caller, empty when there is none', async () => {
  const { spend, account } = setup();
  let r = await call(spend, 'GET', '/spend', { account: account() });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { days: {}, siteDays: {} });
  spend.add(ANN, answer()); spend.add(ANN, answer({ site: true })); spend.add('/users/bob', answer());
  r = await call(spend, 'GET', '/spend', { account: account() });
  assert.deepEqual(r.body, { days: { '2026-03-27': { 'anthropic::claude-sonnet-5': { in: 10, out: 5, n: 1 } } }, siteDays: { '2026-03-27': { 'anthropic::claude-sonnet-5': { in: 10, out: 5, n: 1 } } } });
});

test('DELETE /spend starts the count again, and is fine when there is none', async () => {
  const { spend, account, files } = setup();
  spend.add(ANN, answer()); spend.add('/users/bob', answer());
  let r = await call(spend, 'DELETE', '/spend', { account: account() });
  assert.equal(r.status, 200); assert.deepEqual(r.body, { ok: true }); assert.equal(r.bodyReads, 0);
  assert.deepEqual(spend.read(ANN), { days: {}, siteDays: {} }); assert.equal(files.disk.has('/users/bob/spend.json'), true);      // only the caller's own
  r = await call(spend, 'DELETE', '/spend', { account: account() });
  assert.deepEqual(r.body, { ok: true });
  spend.add(ANN, answer());
  assert.equal(spend.read(ANN).days['2026-03-27']['anthropic::claude-sonnet-5'].n, 1);
});

// IMPROVE5 (server-2): on the disk, a read of the ledger that the disk refuses for a moment (EMFILE under load, EIO) is
// no empty ledger: the next answer of a task would be written over every day counted before. The add throws (tasks.js
// catches it and logs 'task spend') and writes nothing, and GET /spend fails (500); a ledger that is not there, or
// damaged, is still an empty one.
test('on the disk a read of the ledger that the disk refuses writes nothing and fails: every day counted before stays', async t => {
  const fs = require('fs'), os = require('os'), path = require('path'), createFiles = require('../../lib/files');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-spend-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const spend = createSpend({ files: createFiles({ now: Date.now, pid: process.pid }) }), dir = path.join(root, 'ann'), file = path.join(dir, 'spend.json');
  for (const day of ['2026-11-01', '2026-11-02', '2026-11-03']) spend.add(dir, answer({ day, usage: { in: 1000, out: 500 } }));
  const before = fs.readFileSync(file);
  const readFileSync = fs.readFileSync;
  let left = 0;
  fs.readFileSync = function (f, ...a) { if (left > 0 && path.resolve(String(f)) === file) { left--; throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' }); } return readFileSync.call(this, f, ...a); };
  t.after(() => { fs.readFileSync = readFileSync; });
  left = 1;
  assert.throws(() => spend.add(dir, answer({ day: '2026-11-04', usage: { in: 10, out: 5 } })), { code: 'EIO' });
  assert.ok(readFileSync(file).equals(before), 'the three days, byte for byte');
  left = 1;
  await assert.rejects(call(spend, 'GET', '/spend', { account: { dir } }), { code: 'EIO' }, 'not an empty ledger');
  fs.readFileSync = readFileSync;
  assert.deepEqual(Object.keys((await call(spend, 'GET', '/spend', { account: { dir } })).body.days), ['2026-11-01', '2026-11-02', '2026-11-03']);
  spend.add(dir, answer({ day: '2026-11-04', usage: { in: 10, out: 5 } }));
  assert.deepEqual(Object.keys(spend.read(dir).days), ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04'], 'once the disk answers again');
  fs.writeFileSync(file, '{"days":{"2026-11-0');      // damaged: cut off where it was written
  assert.deepEqual(spend.read(dir), { days: {}, siteDays: {} });
  spend.add(dir, answer({ day: '2026-11-05' }));
  assert.deepEqual(Object.keys(spend.read(dir).days), ['2026-11-05'], 'a damaged ledger is an empty one, as before');
  fs.rmSync(file);
  assert.deepEqual((await call(spend, 'GET', '/spend', { account: { dir } })).body, { days: {}, siteDays: {} }, 'none at all');
});
