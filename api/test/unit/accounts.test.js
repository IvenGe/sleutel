'use strict';
// Where the records of a user are (lib/accounts.js), on records kept in memory.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const createAccounts = require('../../lib/accounts');
const { fakeClock, fakeFiles } = require('./fakes');

// The clock starts on 14 November 2023, 22:13:20 UTC. writes counts how often a record was written.
function setup(more = {}) {
  const clock = fakeClock(1700000000000), files = fakeFiles(), writes = { n: 0 }, write = files.writeJson;
  files.writeJson = (f, v) => { writes.n++; write(f, v); };
  return { clock, files, writes, accounts: createAccounts({ dir: '/data/users', files, now: clock.now, ...more }) };
}
const folderOf = email => '/data/users/' + crypto.createHash('sha256').update(email).digest('hex').slice(0, 32);
const DAY = 86400e3;

test('the folder of a user is named after a hash of the e-mail address, not after the address', () => {
  const { accounts } = setup(), a = accounts.open('ann@example.com');
  assert.equal(a.dir, folderOf('ann@example.com'));
  assert.match(a.dir, /^\/data\/users\/[0-9a-f]{32}$/);
  assert.notEqual(accounts.open('bob@example.com').dir, a.dir);
});

test('the first time someone is seen, their folder gets a note of who, since when, and the day they were seen', () => {
  const { accounts, files } = setup(), dir = folderOf('ann@example.com');
  accounts.open('ann@example.com');
  assert.deepEqual(files.disk.get(dir + '/meta.json'), { email: 'ann@example.com', createdAt: '2023-11-14T22:13:20.000Z', seenAt: '2023-11-14' });
  assert.deepEqual([...files.disk.keys()], [dir + '/meta.json']);                              // and nothing else is made
});

test('the day someone was seen last is kept, and written once a day at most', () => {
  const { accounts, files, clock, writes } = setup(), dir = folderOf('ann@example.com');
  accounts.open('ann@example.com'); assert.equal(writes.n, 1);
  for (let k = 0; k < 5; k++) { clock.tick(60e3); accounts.open('ann@example.com'); }
  assert.equal(writes.n, 1);                                                                   // the same day: nothing is written for a request
  clock.tick(2 * 3600e3); accounts.open('ann@example.com');                                    // past midnight
  assert.deepEqual(files.disk.get(dir + '/meta.json'), { email: 'ann@example.com', createdAt: '2023-11-14T22:13:20.000Z', seenAt: '2023-11-15' });
  assert.equal(writes.n, 2);
  clock.tick(40 * DAY); accounts.open('ann@example.com');
  assert.equal(files.disk.get(dir + '/meta.json').seenAt, '2023-12-25'); assert.equal(files.disk.get(dir + '/meta.json').createdAt, '2023-11-14T22:13:20.000Z');
});

// Makes every write fail, the way a full disk does; gives how often a write was tried.
const fullDisk = files => { const tried = { n: 0 }; files.writeJson = () => { tried.n++; throw Object.assign(new Error('ENOSPC: no space left on device, open'), { code: 'ENOSPC' }); }; return tried; };

test('a visit whose day the disk refuses to keep is let in all the same; the failure is logged, and tried again the next day', () => {
  const logged = [], { accounts, files, clock } = setup({ log: (...a) => logged.push(a.join(' ')) }), dir = folderOf('ann@example.com'), write = files.writeJson;
  accounts.open('ann@example.com');                                                            // her first visit: the note is made
  const tried = fullDisk(files); clock.tick(DAY);                                              // the next day the disk is full
  for (let k = 0; k < 3; k++) { const a = accounts.open('ann@example.com'); assert.equal(a.dir, dir); assert.deepEqual(a.idx, { chats: {}, deleted: {} }); }
  assert.equal(tried.n, 1, 'a write that failed is not tried at every request'); assert.equal(logged.length, 1); assert.match(logged[0], /ENOSPC/);
  assert.equal(files.disk.get(dir + '/meta.json').seenAt, '2023-11-14');
  files.writeJson = write; clock.tick(DAY); accounts.open('ann@example.com');                  // room again, a day later
  assert.equal(files.disk.get(dir + '/meta.json').seenAt, '2023-11-16');
});

test('a first visit is let in as well when the disk refuses the note of who it is', () => {
  const logged = [], { accounts, files } = setup({ log: (...a) => logged.push(a.join(' ')) });
  fullDisk(files);
  const a = accounts.open('new@example.com');
  assert.equal(a.dir, folderOf('new@example.com')); assert.deepEqual(a.idx, { chats: {}, deleted: {} });
  assert.equal(logged.length, 1); assert.equal(files.disk.size, 0);
});

test('a folder from before the day was kept is read as it is: who and since when stay, the day comes with the next visit', () => {
  const { accounts, files } = setup(), dir = folderOf('old@example.com');
  files.disk.set(dir + '/meta.json', { email: 'old@example.com', createdAt: '2022-01-01T00:00:00.000Z' });
  files.disk.set(dir + '/index.json', { chats: { 'chat-old': 5 }, deleted: {} });
  assert.deepEqual(accounts.open('old@example.com').idx, { chats: { 'chat-old': 5 }, deleted: {} });
  assert.deepEqual(files.disk.get(dir + '/meta.json'), { email: 'old@example.com', createdAt: '2022-01-01T00:00:00.000Z', seenAt: '2023-11-14' });
});

test('an account knows where its records are', () => {
  const { accounts } = setup(), a = accounts.open('ann@example.com');
  assert.equal(a.chatFile('chat-1'), a.dir + '/chats/chat-1.json');
  assert.equal(a.blob('settings'), a.dir + '/settings.json');
  assert.deepEqual(a.idx, { chats: {}, deleted: {} });
});

test('the index of chats is read when the account is opened and written when it is saved', () => {
  const { accounts, files } = setup(), a = accounts.open('ann@example.com');
  a.idx.chats['chat-1'] = 5; a.idx.deleted['chat-0'] = 4;
  assert.equal(files.disk.has(a.dir + '/index.json'), false);      // nothing is written until it is saved
  a.saveIdx();
  assert.deepEqual(files.disk.get(a.dir + '/index.json'), { chats: { 'chat-1': 5 }, deleted: { 'chat-0': 4 } });
  assert.deepEqual(accounts.open('ann@example.com').idx, { chats: { 'chat-1': 5 }, deleted: { 'chat-0': 4 } });
  assert.deepEqual(accounts.at(a.dir).idx, { chats: { 'chat-1': 5 }, deleted: { 'chat-0': 4 } });
});

test('at() gives the account in a folder without making anything', () => {
  const { accounts, files } = setup(), a = accounts.at('/data/users/abc');
  assert.equal(a.dir, '/data/users/abc'); assert.deepEqual(a.idx, { chats: {}, deleted: {} });
  assert.equal(files.disk.size, 0);
});

test('dirs gives the folders of all users, and none when there are no users yet', () => {
  const { accounts } = setup();
  assert.deepEqual(accounts.dirs(), []);
  const a = accounts.open('ann@example.com'), b = accounts.open('bob@example.com');
  assert.deepEqual(accounts.dirs().sort(), [a.dir, b.dir].sort());
});

test('activeDirs gives the folders of the people the server still works for: seen in the last 30 days', () => {
  const { accounts, clock } = setup();
  assert.deepEqual(accounts.activeDirs(), []);
  const ann = accounts.open('ann@example.com').dir; clock.tick(10 * DAY);
  const bob = accounts.open('bob@example.com').dir;
  assert.deepEqual(accounts.activeDirs().sort(), [ann, bob].sort());
  clock.tick(20 * DAY); assert.deepEqual(accounts.activeDirs().sort(), [ann, bob].sort());      // 30 days after Ann was seen: still counts
  clock.tick(DAY + 2 * 3600e3); assert.deepEqual(accounts.activeDirs(), [bob]);                 // the 31st day is over
  assert.deepEqual(accounts.dirs().sort(), [ann, bob].sort());                                  // her folder is still there
  accounts.open('ann@example.com');                                                             // she comes back
  assert.deepEqual(accounts.activeDirs().sort(), [ann, bob].sort());
});

test('activeDirs leaves out who could no longer sign in, however short ago they were seen', () => {
  const list = ['ann@example.com'], { accounts } = setup({ mayEnter: email => list.includes(email) });
  const ann = accounts.open('ann@example.com').dir, former = accounts.open('former@example.com').dir;
  assert.deepEqual(accounts.activeDirs(), [ann]);
  list.push('former@example.com'); assert.deepEqual(accounts.activeDirs().sort(), [ann, former].sort());      // back on the list: counts again
});

test('activeDirs: a folder from before the day was kept counts from the last trace of a visit, not from the upgrade', () => {
  const { accounts, files, clock } = setup(), at = (email, made) => { const dir = folderOf(email); files.disk.set(dir + '/meta.json', { email, createdAt: made }); return dir; };
  const NOW = clock.now(), left = at('left@example.com', '2022-01-01T00:00:00.000Z'), busy = at('busy@example.com', '2022-01-01T00:00:00.000Z'), fresh = at('fresh@example.com', '2023-11-10T08:00:00.000Z');
  const coder = at('coder@example.com', '2022-01-01T00:00:00.000Z'), reader = at('reader@example.com', '2022-01-01T00:00:00.000Z');
  files.times.set(left + '/settings.json', Date.UTC(2023, 5, 1));                              // last changed something in June
  files.times.set(busy + '/settings.json', Date.UTC(2023, 5, 1)); files.times.set(busy + '/projects.json', NOW - 10 * DAY);
  files.times.set(coder + '/sandbox-log.jsonl', NOW - 2 * DAY); files.times.set(reader + '/kb', NOW - 3 * DAY);
  // the server writes these itself (a task does), so they say nothing about a visit
  for (const f of ['/index.json', '/tasks.json', '/chats/tasktask-1.json', '/spend.json', '/shares.json']) files.times.set(left + f, NOW - 3600e3);
  assert.deepEqual(accounts.activeDirs().sort(), [busy, coder, fresh, reader].sort());       // the folder of someone made four days ago counts from that day
  clock.tick(21 * DAY); assert.deepEqual(accounts.activeDirs().sort(), [coder, fresh, reader].sort());      // 31 days after the last change of the projects
  clock.tick(10 * DAY); assert.deepEqual(accounts.activeDirs(), []);
  accounts.open('left@example.com');                                                            // who comes back is counted from that visit
  assert.deepEqual(accounts.activeDirs(), [left]);
});

test('activeDirs writes nothing, so a folder that cannot be written keeps nobody out of the round', () => {
  const { accounts, files } = setup(), old = folderOf('old@example.com');
  const bob = accounts.open('bob@example.com').dir;
  files.disk.set(old + '/meta.json', { email: 'old@example.com', createdAt: '2023-11-01T00:00:00.000Z' });      // from before the day was kept
  const tried = fullDisk(files);                                                                // and the disk takes no writes
  assert.deepEqual(accounts.activeDirs().sort(), [bob, old].sort());
  assert.equal(tried.n, 0); assert.deepEqual(files.disk.get(old + '/meta.json'), { email: 'old@example.com', createdAt: '2023-11-01T00:00:00.000Z' });
});

test('activeDirs leaves out a folder that does not say whose it is, or when its owner was seen', () => {
  const { accounts, files, writes } = setup();
  files.disk.set('/data/users/aaaa/index.json', { chats: {}, deleted: {} });                    // no note at all
  files.disk.set('/data/users/bbbb/meta.json', { createdAt: '2023-01-01T00:00:00.000Z', seenAt: '2023-11-14' });
  files.disk.set('/data/users/cccc/meta.json', { email: 12, seenAt: '2023-11-14' });
  files.disk.set('/data/users/dddd/meta.json', { email: 'd@example.com', seenAt: 'yesterday' });
  files.disk.set('/data/users/eeee/meta.json', { email: 'e@example.com', seenAt: null });
  files.disk.set('/data/users/ffff/meta.json', null);
  assert.deepEqual(accounts.activeDirs(), []); assert.equal(writes.n, 0);
});

test('settingsOf gives what the user saved in the app, and nothing when there is nothing', () => {
  const { accounts, files } = setup();
  assert.deepEqual(accounts.settingsOf('/data/users/abc'), {});
  files.disk.set('/data/users/abc/settings.json', { rev: 7, data: { system: 'Be brief.', lock: null } });
  assert.deepEqual(accounts.settingsOf('/data/users/abc'), { system: 'Be brief.', lock: null });
  files.disk.set('/data/users/abc/settings.json', { rev: 8, data: null });
  assert.deepEqual(accounts.settingsOf('/data/users/abc'), {});
  files.disk.set('/data/users/abc/settings.json', null);
  assert.deepEqual(accounts.settingsOf('/data/users/abc'), {});
});
