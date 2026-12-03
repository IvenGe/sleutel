'use strict';
// Where the records of a user are (lib/accounts.js), on records kept in memory.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const createAccounts = require('../../lib/accounts');
const { fakeClock, fakeFiles } = require('./fakes');

function setup() {
  const clock = fakeClock(1700000000000), files = fakeFiles();
  return { clock, files, accounts: createAccounts({ dir: '/data/users', files, now: clock.now }) };
}
const folderOf = email => '/data/users/' + crypto.createHash('sha256').update(email).digest('hex').slice(0, 32);

test('the folder of a user is named after a hash of the e-mail address, not after the address', () => {
  const { accounts } = setup(), a = accounts.open('ann@example.com');
  assert.equal(a.dir, folderOf('ann@example.com'));
  assert.match(a.dir, /^\/data\/users\/[0-9a-f]{32}$/);
  assert.notEqual(accounts.open('bob@example.com').dir, a.dir);
});

test('the first time someone is seen, their folder gets a note of who and when', () => {
  const { accounts, files, clock } = setup(), dir = folderOf('ann@example.com');
  accounts.open('ann@example.com');
  assert.deepEqual(files.disk.get(dir + '/meta.json'), { email: 'ann@example.com', createdAt: '2023-11-14T22:13:20.000Z' });
  clock.tick(86400e3); accounts.open('ann@example.com');
  assert.equal(files.disk.get(dir + '/meta.json').createdAt, '2023-11-14T22:13:20.000Z');      // not written again
  assert.deepEqual([...files.disk.keys()], [dir + '/meta.json']);                              // and nothing else is made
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
