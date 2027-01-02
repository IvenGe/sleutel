'use strict';
// Where the records of a user are (lib/accounts.js), on records kept in memory.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const createAccounts = require('../../lib/accounts');
const { fakeClock, fakeFiles } = require('./fakes');
const { headOfText } = require('../../lib/files');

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
  assert.deepEqual([...files.disk.keys()], [dir + '/meta.json', dir + '/index.json']);         // and nothing else is made than the index of the first request (3.2: its revision floor)
  assert.deepEqual(files.disk.get(dir + '/index.json'), { rev: 1700000000000, chats: {}, deleted: {} });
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
// (Every write: the plain ones and the durable ones of a change, as the repair at a first request.)
const fullDisk = files => { const tried = { n: 0 }; files.writeJson = files.writeJsonDurable = files.writeTextDurable = () => { tried.n++; throw Object.assign(new Error('ENOSPC: no space left on device, open'), { code: 'ENOSPC' }); }; return tried; };

test('a visit whose day the disk refuses to keep is let in all the same; the failure is logged, and tried again the next day', () => {
  const logged = [], { accounts, files, clock } = setup({ log: (...a) => logged.push(a.join(' ')) }), dir = folderOf('ann@example.com'), write = files.writeJson;
  accounts.open('ann@example.com');                                                            // her first visit: the note is made
  const tried = fullDisk(files); clock.tick(DAY);                                              // the next day the disk is full
  for (let k = 0; k < 3; k++) { const a = accounts.open('ann@example.com'); assert.equal(a.dir, dir); assert.deepEqual(a.idx, { rev: 1700000000000, chats: {}, deleted: {} }); }
  assert.equal(tried.n, 1, 'a write that failed is not tried at every request'); assert.equal(logged.length, 1); assert.match(logged[0], /ENOSPC/);
  assert.equal(files.disk.get(dir + '/meta.json').seenAt, '2023-11-14');
  files.writeJson = write; clock.tick(DAY); accounts.open('ann@example.com');                  // room again, a day later (the account was repaired on her first visit)
  assert.equal(files.disk.get(dir + '/meta.json').seenAt, '2023-11-16');
});

test('a first visit is let in as well when the disk refuses the note of who it is', () => {
  const logged = [], { accounts, files } = setup({ log: (...a) => logged.push(a.join(' ')) });
  fullDisk(files);
  const a = accounts.open('new@example.com');
  assert.equal(a.dir, folderOf('new@example.com')); assert.deepEqual(a.idx, { chats: {}, deleted: {} });
  assert.equal(logged.length, 2); assert.match(logged[0], /meta\.json[\s\S]*ENOSPC/); assert.match(logged[1], /repair[\s\S]*ENOSPC/);      // the note, and the index of the first request
  assert.equal(files.disk.size, 0);
});

// IMPROVE5 (server-2): a read of meta.json that the disk refuses for a moment (EIO, EMFILE under load) is no folder
// without a note: the note would be made again, with today as the day the account was made. The failure is logged in the
// words of a note that could not be written, nothing is written, and the note is kept next day; a note that is not
// there is made, and a damaged one (no JSON) is made again, as before.
test('a read of the note of who and since when that the disk refuses writes nothing: the day the account was made stays, and the failure is logged', () => {
  const logged = [], { accounts, files, clock, writes } = setup({ log: (...a) => logged.push(a.join(' ')) }), dir = folderOf('old@example.com'), f = dir + '/meta.json';
  files.disk.set(f, { email: 'old@example.com', createdAt: '2022-11-14T10:00:00.000Z', seenAt: '2023-11-01' });
  const { readJson, readJsonIfThere } = files;
  let left = 1;
  const refused = g => g === f && left-- > 0;
  files.readJson = (g, d) => (refused(g) ? d : readJson(g, d));      // the lenient read gives what it was told to give, as files.js does
  files.readJsonIfThere = g => { if (refused(g)) throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' }); return readJsonIfThere(g); };
  const a = accounts.open('old@example.com');
  assert.equal(a.dir, dir, 'let in all the same');
  assert.deepEqual(files.disk.get(f), { email: 'old@example.com', createdAt: '2022-11-14T10:00:00.000Z', seenAt: '2023-11-01' }, 'the note as it was: since last year');
  assert.equal(writes.n, 0, 'nothing written');
  assert.equal(logged.length, 1); assert.match(logged[0], /^the day of a visit could not be written down in .*meta\.json: EIO/);
  clock.tick(86400e3); accounts.open('old@example.com');
  assert.deepEqual(files.disk.get(f), { email: 'old@example.com', createdAt: '2022-11-14T10:00:00.000Z', seenAt: '2023-11-15' }, 'the next day the day is kept');
  files.readJsonIfThere = g => { if (g === f) throw new SyntaxError('Unexpected end of JSON input'); return readJsonIfThere(g); };
  files.readJson = (g, d) => (g === f ? d : readJson(g, d));
  clock.tick(86400e3); accounts.open('old@example.com');
  assert.deepEqual(files.disk.get(f), { email: 'old@example.com', createdAt: '2023-11-16T22:13:20.000Z', seenAt: '2023-11-16' }, 'a damaged note is made again, as before');
});

test('a folder from before the day was kept is read as it is: who and since when stay, the day comes with the next visit', () => {
  const { accounts, files } = setup(), dir = folderOf('old@example.com');
  files.disk.set(dir + '/meta.json', { email: 'old@example.com', createdAt: '2022-01-01T00:00:00.000Z' });
  files.disk.set(dir + '/index.json', { chats: { 'chat-old': 5 }, deleted: {} }); files.disk.set(dir + '/chats/chat-old.json', { rev: 5, data: { id: 'chat-old' } });
  assert.deepEqual(accounts.open('old@example.com').idx, { rev: 1700000000000, chats: { 'chat-old': 5 }, deleted: {} });      // as it is, with the revision floor of its first request
  assert.deepEqual(files.disk.get(dir + '/meta.json'), { email: 'old@example.com', createdAt: '2022-01-01T00:00:00.000Z', seenAt: '2023-11-14' });
});

test('an account knows where its records are', () => {
  const { accounts } = setup(), a = accounts.open('ann@example.com');
  assert.equal(a.chatFile('chat-1'), a.dir + '/chats/chat-1.json');
  assert.equal(a.blob('settings'), a.dir + '/settings.json');
  assert.deepEqual(a.idx, { rev: 1700000000000, chats: {}, deleted: {} });
});

test('the index of chats is read when the account is opened and written when it is saved', () => {
  const { accounts, files } = setup(), a = accounts.open('ann@example.com');
  a.idx.chats['chat-1'] = 5; a.idx.deleted['chat-0'] = 4;
  assert.deepEqual(files.disk.get(a.dir + '/index.json'), { rev: 1700000000000, chats: {}, deleted: {} });      // what the first request wrote; nothing more is written until it is saved
  a.saveIdx();
  assert.deepEqual(files.disk.get(a.dir + '/index.json'), { rev: 1700000000000, chats: { 'chat-1': 5 }, deleted: { 'chat-0': 4 } });
  assert.deepEqual(accounts.open('ann@example.com').idx, { rev: 1700000000000, chats: { 'chat-1': 5 }, deleted: { 'chat-0': 4 } });
  assert.deepEqual(accounts.at(a.dir).idx, { rev: 1700000000000, chats: { 'chat-1': 5 }, deleted: { 'chat-0': 4 } });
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

test('settingsOf: a read of the settings the disk refuses for one moment (EIO, EMFILE) throws, so encryption that is on is never taken for off; a file that holds no settings counts as none, as storage.js takes it (data loss)', () => {
  const { accounts, files } = setup(), dir = '/data/users/abc', f = dir + '/settings.json';
  files.disk.set(f, { rev: 7, by: 'p1:tab-1', wid: '', k: 'fp-1', hist: [], shas: [], at: 7, data: { theme: 'dark', lock: { salt: 'fp-1', iter: 1 }, vault: { enc: 'sealed' } } });
  assert.deepEqual(accounts.settingsOf(dir).lock, { salt: 'fp-1', iter: 1 });
  for (const code of ['EIO', 'EMFILE']) {
    const { readHead, readText, readJson } = files, failure = () => Object.assign(new Error(code + ': the disk refused, open ' + f), { code });
    files.readHead = g => { if (g === f) throw failure(); return readHead(g); };
    files.readText = g => { if (g === f) throw failure(); return readText(g); };
    files.readJson = (g, d) => (g === f ? d : readJson(g, d));      // the lenient read gives what it was told to give, as files.js does
    assert.throws(() => accounts.settingsOf(dir), new RegExp(code), 'a task would write its answer readable, the sandbox log the commands');
    Object.assign(files, { readHead, readText, readJson });
  }
  const { readHead, readJson } = files;
  files.readHead = g => (g === f ? headOfText('{"rev":7,"data":{"lock":{"sa') : readHead(g));
  files.readJson = (g, d) => (g === f ? d : readJson(g, d));
  assert.deepEqual(accounts.settingsOf(dir), {}, 'cut off: no settings, as storage.js reads them (lockIn)');
  files.readHead = readHead; files.readJson = readJson;
  files.disk.set(f, { rev: 8, data: ['a', 'list'] });
  assert.deepEqual(accounts.settingsOf(dir), {});
});

/* ---------------- change: one step of an account, written durably and in order (SYNC-DESIGN 3.1, 3.2) ---------------- */
// The steps of a change are written with the durable functions of the files (writeJsonDurable, writeTextDurable,
// removeDurable); files.log of the fake files lists them in the order they were made.
const fs = require('fs'), os = require('os'), path = require('path');
const createFiles = require('../../lib/files');
const { fakeChange, fakeAccount } = require('./fakes');
const ANN = folderOf('ann@example.com'), T0 = 1700000000000;
// A head as Release 1 writes it, data last.
const headAt = (rev, data, more = {}) => ({ rev, by: 'p1:tab-a', wid: 'w' + rev, k: '', hist: [], shas: [], at: rev, ...more, data });
const chatData = (id, text = 'hello') => ({ id, title: id, messages: [{ role: 'user', content: [{ type: 'text', text }] }] });
const indexOf = (files, dir = ANN) => files.disk.get(dir + '/index.json');
const indexWrites = (files, dir = ANN) => files.log.filter(e => e[0] === 'write' && e[1] === dir + '/index.json').length;
// Every durable write fails, the way a full disk does; gives how often one was tried.
const fullDurable = files => {
  const tried = { n: 0 }, no = () => { tried.n++; throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); };
  files.writeJsonDurable = no; files.writeTextDurable = no; files.removeDurable = no;
  return tried;
};

test('change hands fn the index and io, and writes what fn asked for in this order: records, trash moves, proposals, the index', () => {
  const { accounts, files, clock } = setup();
  files.disk.set(ANN + '/index.json', { chats: { 'chat-old': 5 }, deleted: {} });
  files.disk.set(ANN + '/chats/chat-old.json', headAt(5, chatData('chat-old')));
  files.disk.set(ANN + '/legacy/p-0001.json', { pid: 'p-0001', kind: 'del', id: 'chat-x', by: 'p0:0123456789ab', at: 1, k: '', sha: 'chat-x', size: 0 });
  accounts.open('ann@example.com'); files.log.length = 0;
  const proposal = { pid: 'p-0002', kind: 'chat', id: 'chat-y', by: 'p0:0123456789ab', at: clock.now(), k: '', sha: '0123456789abcdef', size: 2, data: {} };
  const answer = accounts.change(ANN, (idx, io) => {
    assert.deepEqual(idx, { rev: T0, chats: { 'chat-old': 5 }, deleted: {} });
    io.writeProposal(proposal);                                                    // asked for in another order than they are made
    io.moveToTrash({ name: 'chat-old@5', id: 'chat-old', rev: 5, at: clock.now(), by: 'p1:tab-b' });
    io.removeProposal('p-0001');
    io.write(io.chatFile('chat-new'), headAt(T0 + 1, chatData('chat-new')));
    idx.rev = T0 + 2; idx.chats['chat-new'] = T0 + 1; delete idx.chats['chat-old']; idx.deleted['chat-old'] = T0 + 2;
    return { revs: { 'chat-new': T0 + 1 } };
  });
  assert.deepEqual(answer, { revs: { 'chat-new': T0 + 1 } }, 'what fn gives is the answer');
  assert.deepEqual(files.log, [
    ['write', ANN + '/chats/chat-new.json'],
    ['write', ANN + '/trash/chat-old@5.json'], ['remove', ANN + '/chats/chat-old.json'],
    ['write', ANN + '/legacy/p-0002.json'], ['remove', ANN + '/legacy/p-0001.json'],
    ['write', ANN + '/index.json'],
  ]);
  assert.deepEqual(files.disk.get(ANN + '/trash/chat-old@5.json'), { at: T0, by: 'p1:tab-b', k: '', rec: headAt(5, chatData('chat-old')) }, 'with the k of the record beside who and when');
  assert.deepEqual(files.disk.get(ANN + '/legacy/p-0002.json'), proposal);
  assert.deepEqual(indexOf(files), { rev: T0 + 2, chats: { 'chat-new': T0 + 1 }, deleted: { 'chat-old': T0 + 2 } });
  assert.deepEqual(accounts.at(ANN).idx, indexOf(files));
});

test('a change that asks for nothing writes nothing; one that only changes the index writes only the index, and one that leaves the index as it was does not write it', () => {
  const { accounts, files } = setup();
  accounts.open('ann@example.com'); files.log.length = 0;
  assert.equal(accounts.change(ANN, idx => idx.chats['chat-1']), undefined);
  assert.equal(accounts.change(ANN, (idx, io) => { io.readFile(ANN + '/tasks.json', null); return 'read only'; }), 'read only');
  assert.deepEqual(files.log, []);
  accounts.change(ANN, idx => { idx.oldSeen = T0; });
  assert.deepEqual(files.log, [['write', ANN + '/index.json']]); assert.equal(indexOf(files).oldSeen, T0);
  files.log.length = 0;
  accounts.change(ANN, (idx, io) => { io.write(ANN + '/tasks.json', []); });
  assert.deepEqual(files.log, [['write', ANN + '/tasks.json']], 'a record alone: one durable write, not two');
  assert.equal(accounts.at(ANN).change(idx => idx.oldSeen), T0, 'an account gives its own change');
});

test('when fn throws, nothing is written: not the records, not the trash, not the proposals, not the index', () => {
  const { accounts, files, clock } = setup();
  files.disk.set(ANN + '/chats/chat-old.json', headAt(5, chatData('chat-old')));
  accounts.open('ann@example.com'); files.log.length = 0;
  const before = new Map(files.disk);
  let kept;
  assert.throws(() => accounts.change(ANN, (idx, io) => {
    kept = io;
    io.write(io.chatFile('chat-new'), headAt(T0 + 1, chatData('chat-new'))); io.moveToTrash({ name: 'chat-old@5', id: 'chat-old', rev: 5, at: clock.now(), by: 'x' });
    io.writeProposal({ pid: 'p-0003', kind: 'del', id: 'chat-z' }); io.removeProposal('p-0001');
    idx.rev = T0 + 9; idx.chats['chat-new'] = T0 + 1;
    throw new Error('a rule said no');
  }), /a rule said no/);
  assert.deepEqual(files.log, []); assert.deepEqual(files.disk, before);
  for (const use of [() => kept.write(kept.chatFile('late'), {}), () => kept.moveToTrash({ name: 'chat-old@5', id: 'chat-old' }), () => kept.writeProposal({ pid: 'p-0004' }), () => kept.removeProposal('p-0004')])
    assert.throws(use, /after its change/, 'io is closed once its change is over');
});

test('fn is synchronous: an async fn, or one that gives a promise, is refused before anything is written', async () => {
  const { accounts, files } = setup();
  accounts.open('ann@example.com'); files.log.length = 0;
  let ran = false;
  assert.throws(() => accounts.change(ANN, async (idx, io) => { ran = true; io.write(io.chatFile('chat-1'), {}); }), TypeError);
  assert.equal(ran, false, 'an async fn is not even called');
  assert.throws(() => accounts.change(ANN, (idx, io) => { io.write(io.chatFile('chat-1'), headAt(1, {})); idx.rev = 1e15; return Promise.resolve('later'); }), /synchronous/);
  assert.throws(() => accounts.change(ANN, () => Promise.reject(new Error('rejected later'))), /synchronous/);
  assert.throws(() => accounts.change(ANN, () => ({ then() {} })), /synchronous/);
  await new Promise(done => setImmediate(done));      // a promise that was refused rejects without an unhandled rejection
  assert.deepEqual(files.log, []); assert.equal(indexOf(files).rev, T0);
  assert.throws(() => accounts.change(ANN, 'not a function'), TypeError);
});

test('a change of an account inside a change of the same account is refused, so the outer one cannot write back an index read before the inner one', () => {
  const { accounts, files } = setup(), bob = folderOf('bob@example.com');
  accounts.open('ann@example.com'); accounts.open('bob@example.com'); files.log.length = 0;
  assert.throws(() => accounts.change(ANN, idx => { idx.oldSeen = 1; accounts.change(ANN, inner => { inner.oldSeen = 2; }); }), /already/);
  assert.deepEqual(files.log, [], 'neither the inner nor the outer change wrote');
  assert.throws(() => accounts.change(ANN, () => accounts.at(ANN).change(() => {})), /already/, 'also through the account of at()');
  // another account may be changed inside, and the account is free again once its change is over, also after a throw
  accounts.change(ANN, idx => { idx.oldSeen = 3; accounts.change(bob, inner => { inner.oldSeen = 4; }); });
  assert.equal(indexOf(files).oldSeen, 3); assert.equal(indexOf(files, bob).oldSeen, 4);
  assert.throws(() => accounts.change(ANN, () => { throw new Error('no'); }), /no/);
  accounts.change(ANN, idx => { idx.oldSeen = 5; }); assert.equal(indexOf(files).oldSeen, 5);
  const fake = fakeFiles();
  assert.throws(() => fakeChange(fake)(ANN, () => fakeChange(fake)(ANN, () => {})), /already/, 'fakeChange refuses it as well');
  assert.throws(() => fakeAccount(fake).change(() => fakeAccount(fake).change(() => {})), /already/, 'also through two fake accounts on the same files');
});

test('io reads what is on disk, and refuses to write outside the account, its own index, or a name that leaves its folder', () => {
  const { accounts, files } = setup();
  files.disk.set(ANN + '/index.json', { chats: { 'chat-1': 5 }, deleted: {} }); files.disk.set(ANN + '/chats/chat-1.json', { rev: 5, data: chatData('chat-1') });
  files.disk.set(ANN + '/tasks.json', { tasks: [] });
  accounts.open('ann@example.com'); files.log.length = 0;
  accounts.change(ANN, (idx, io) => {
    assert.equal(io.dir, ANN); assert.equal(io.chatFile('chat-1'), ANN + '/chats/chat-1.json'); assert.equal(io.blob('settings'), ANN + '/settings.json');
    assert.deepEqual(io.readFile(ANN + '/tasks.json', null), { tasks: [] }); assert.equal(io.readFile(ANN + '/none.json', 'nothing'), 'nothing');
    assert.deepEqual(io.readHead(io.chatFile('chat-1')), { rev: 5, by: 'p0:', wid: '', k: '', hist: [], shas: [], text: JSON.stringify(chatData('chat-1')) });
    assert.equal(io.readHead(io.chatFile('chat-none')), null);
    assert.deepEqual(io.names('chats'), ['chat-1.json']); assert.deepEqual(io.names('trash'), []);
    for (const f of ['/data/users/other/chats/x.json', ANN + '/../other/x.json', ANN + '/index.json', ANN, ANN + 'x/chats/c.json', 'chats/x.json'])
      assert.throws(() => io.write(f, {}), TypeError, f);
    for (const name of ['../x@1', 'a/b@1', '', '.hidden@1', 7]) assert.throws(() => io.moveToTrash({ name, id: 'chat-1', at: 1, by: 'x' }), TypeError, String(name));
    assert.throws(() => io.moveToTrash({ name: 'chat-1@5', id: '../index', at: 1, by: 'x' }), TypeError);
    for (const pid of ['../x', 'a/b', '', '.x', 7, undefined]) { assert.throws(() => io.writeProposal({ pid }), TypeError, String(pid)); assert.throws(() => io.removeProposal(pid), TypeError, String(pid)); }
  });
  assert.deepEqual(files.log, []);
});

test('a move to the trash keeps the record as it was with when, who and its lock (k: of its head, or of its data for a record of the version before); with drop it only takes the record away', () => {
  const { accounts, files } = setup(), old = headAt(5, chatData('chat-1'), { hist: [[3, 'w3']] });
  files.disk.set(ANN + '/index.json', { chats: { 'chat-1': 5, 'chat-2': 6, 'chat-4': 8, 'chat-5': 9 }, deleted: {} });
  files.disk.set(ANN + '/chats/chat-1.json', old); files.disk.set(ANN + '/chats/chat-2.json', { rev: 6, data: chatData('chat-2') });
  files.disk.set(ANN + '/chats/chat-4.json', { rev: 8, data: { id: 'chat-4', enc: 'x', k: 'salt-4' } }); files.disk.set(ANN + '/chats/chat-5.json', headAt(9, { id: 'chat-5', enc: 'y' }, { k: 'salt-5' }));
  files.disk.set(ANN + '/trash/chat-2@6.json', { at: 2, by: 'p1:tab-first', rec: { rev: 6, data: chatData('chat-2') } });
  accounts.open('ann@example.com'); files.log.length = 0;
  accounts.change(ANN, (idx, io) => {
    io.moveToTrash({ name: 'chat-1@5', id: 'chat-1', rev: 5, at: T0, by: 'p1:tab-b' });
    io.moveToTrash({ name: 'chat-2@6', id: 'chat-2', rev: 6, at: T0, by: 'repair', drop: true });
    io.moveToTrash({ name: 'chat-3@7', id: 'chat-3', rev: 7, at: T0, by: 'repair' });      // no file: nothing to move
    io.moveToTrash({ name: 'chat-4@8', id: 'chat-4', rev: 8, at: T0, by: 'p1:tab-b' });      // a sealed record of the version before
    io.moveToTrash({ name: 'chat-5@9', id: 'chat-5', rev: 9, at: T0, by: 'p1:tab-b' });      // one sealed by Release 1
  });
  assert.deepEqual(files.disk.get(ANN + '/trash/chat-1@5.json'), { at: T0, by: 'p1:tab-b', k: '', rec: old });
  assert.deepEqual(files.disk.get(ANN + '/trash/chat-4@8.json'), { at: T0, by: 'p1:tab-b', k: 'salt-4', rec: { rev: 8, data: { id: 'chat-4', enc: 'x', k: 'salt-4' } } });
  assert.deepEqual(files.disk.get(ANN + '/trash/chat-5@9.json').k, 'salt-5');
  assert.deepEqual(files.disk.get(ANN + '/trash/chat-2@6.json'), { at: 2, by: 'p1:tab-first', rec: { rev: 6, data: chatData('chat-2') } }, 'the entry and who deleted it stay');
  assert.equal(files.disk.has(ANN + '/chats/chat-1.json'), false); assert.equal(files.disk.has(ANN + '/chats/chat-2.json'), false);
  assert.equal(files.disk.has(ANN + '/trash/chat-3@7.json'), false);
});

test('io.dropTrash takes a trash entry away for good, before anything else the change writes (turning the lock on removes the plain ones: a crash after them leaves none beside a lock already written); io.readText reads a file as it is', () => {
  const { accounts, files } = setup(), entry = { at: 2, by: 'p1:tab-a', rec: headAt(5, chatData('chat-1')) };
  files.disk.set(ANN + '/index.json', { chats: { 'chat-2': 6 }, deleted: { 'chat-1': 7 } });
  files.disk.set(ANN + '/chats/chat-2.json', headAt(6, chatData('chat-2')));
  files.disk.set(ANN + '/trash/chat-1@5.json', entry);
  accounts.open('ann@example.com'); files.log.length = 0;
  accounts.change(ANN, (idx, io) => {
    assert.equal(io.readText(ANN + '/trash/chat-1@5.json'), JSON.stringify(entry)); assert.equal(io.readText(ANN + '/trash/none.json'), null);
    io.write(io.blob('settings'), headAt(T0 + 1, { lock: { salt: 'F' } }));
    io.moveToTrash({ name: 'chat-2@6', id: 'chat-2', at: T0, by: 'p1:tab-b' });
    io.dropTrash('chat-1@5'); io.dropTrash('chat-9@9');      // one that is not there: nothing to take away
    for (const name of ['../x@1', 'a/b@1', '', '.hidden@1', 7, undefined]) assert.throws(() => io.dropTrash(name), TypeError, String(name));
    idx.p0 = 'closed';
  });
  assert.deepEqual(files.log, [['remove', ANN + '/trash/chat-1@5.json'], ['write', ANN + '/settings.json'], ['write', ANN + '/trash/chat-2@6.json'], ['remove', ANN + '/chats/chat-2.json'], ['write', ANN + '/index.json']]);
  assert.deepEqual([...files.disk.keys()].filter(f => f.includes('/trash/')), [ANN + '/trash/chat-2@6.json']);
  assert.throws(() => accounts.change(ANN, (idx, io) => { io.dropTrash('chat-2@6'); throw new Error('no'); }), /no/);
  assert.ok(files.disk.has(ANN + '/trash/chat-2@6.json'), 'a change that throws drops nothing');
});

test('change on a real disk: the trash entry holds the record file text for text, and what change wrote is read back', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-change-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const clock = fakeClock(T0), files = createFiles({ now: clock.now, pid: 4242 }), accounts = createAccounts({ dir: root, files, now: clock.now });
  const dir = accounts.open('ann@example.com').dir, file = path.join(dir, 'chats', 'chat-1.json');
  const text = JSON.stringify(headAt(T0 + 1, { ...chatData('chat-1', 'a "quoted" } text'), enc: '' }));
  accounts.change(dir, (idx, io) => { io.write(file, JSON.parse(text)); idx.rev = T0 + 1; idx.chats['chat-1'] = T0 + 1; });
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  accounts.change(dir, (idx, io) => {
    assert.equal(io.readHead(file).text, JSON.stringify(JSON.parse(text).data));
    io.moveToTrash({ name: 'chat-1@' + (T0 + 1), id: 'chat-1', rev: T0 + 1, at: T0 + 2, by: 'p1:tab-"b"' });
    idx.rev = T0 + 2; delete idx.chats['chat-1']; idx.deleted['chat-1'] = T0 + 2;
  });
  assert.equal(fs.readFileSync(path.join(dir, 'trash', `chat-1@${T0 + 1}.json`), 'utf8'), `{"at":${T0 + 2},"by":"p1:tab-\\"b\\"","k":"","rec":${text}}`);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')), { rev: T0 + 2, chats: {}, deleted: { 'chat-1': T0 + 2 } });
  for (const d of ['', 'chats', 'trash']) assert.equal(fs.statSync(path.join(dir, d)).mode & 0o777, 0o700, d);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'chats')), [], 'no temporary file stays behind');
});

/* ---------------- the repair at an account's first request (3.2 repairPlan, 7.6) ---------------- */

test('the repair runs once per account and process, at its first request, whether it reads or writes; a new process repairs again', () => {
  const { accounts, files, clock } = setup(), bob = folderOf('bob@example.com');
  files.disk.set(ANN + '/index.json', { chats: { 'chat-1': 5 }, deleted: {} }); files.disk.set(ANN + '/chats/chat-1.json', { rev: 5, data: chatData('chat-1') });
  accounts.at(ANN); assert.equal(indexWrites(files), 0, 'at() alone reads, as the scheduler does');
  accounts.open('ann@example.com');                                                              // her first request, a read (GET /sync)
  assert.equal(indexWrites(files), 1); assert.deepEqual(indexOf(files), { rev: T0, chats: { 'chat-1': 5 }, deleted: {} });
  clock.tick(1000);
  accounts.open('ann@example.com'); accounts.open('ann@example.com'); accounts.change(ANN, () => {});
  assert.equal(indexWrites(files), 1, 'once per account and process');
  // Bob's first request is a change (a task does at() and then change): the repair comes first, and fn sees it
  files.disk.set(bob + '/chats/chat-b.json', { rev: 7, data: chatData('chat-b') });
  const seen = accounts.change(bob, idx => ({ ...idx }));
  assert.deepEqual(seen, { rev: T0 + 1001, chats: { 'chat-b': T0 + 1001 }, deleted: {} }); assert.equal(indexWrites(files, bob), 1);
  accounts.open('bob@example.com'); assert.equal(indexWrites(files, bob), 1);
  // the next process of the server
  clock.tick(1000);
  const next = createAccounts({ dir: '/data/users', files, now: clock.now });
  next.open('ann@example.com'); next.open('ann@example.com');
  assert.equal(indexWrites(files), 2); assert.equal(indexOf(files).rev, T0 + 2000);
});

test('the floor: the first request lifts idx.rev above every revision on disk and to at least its clock; a new account starts with an index at that rev', () => {
  const { accounts, files, clock } = setup(), bob = folderOf('bob@example.com'), cy = folderOf('cy@example.com');
  accounts.open('new@example.com');
  assert.deepEqual(indexOf(files, folderOf('new@example.com')), { rev: T0, chats: {}, deleted: {} });
  // revisions on disk ahead of the clock (a clock that went back): the floor is the highest of them
  files.disk.set(bob + '/index.json', { chats: { 'chat-1': T0 + 5000 }, deleted: { 'chat-0': T0 + 7000 } });
  files.disk.set(bob + '/chats/chat-1.json', { rev: T0 + 5000, data: chatData('chat-1') });
  files.disk.set(bob + '/settings.json', { rev: T0 + 9000, data: { theme: 'dark' } }); files.disk.set(bob + '/projects.json', headAt(T0 + 8000, []));
  accounts.open('bob@example.com');
  assert.deepEqual(indexOf(files, bob), { rev: T0 + 9000, chats: { 'chat-1': T0 + 5000 }, deleted: { 'chat-0': T0 + 7000 } });
  // an index whose own counter is ahead keeps it; the rest of what it holds stays as it is
  files.disk.set(cy + '/index.json', { rev: T0 + 20000, chats: {}, deleted: {}, p0: 'open', oldSeen: T0 - 5 });
  clock.tick(10);
  accounts.open('cy@example.com');
  assert.deepEqual(indexOf(files, cy), { rev: T0 + 20000, chats: {}, deleted: {}, p0: 'open', oldSeen: T0 - 5 });
  assert.equal(indexWrites(files, cy), 0, 'an index that needs nothing is not written again');
});

test('a crash between the record write and the index write leaves a folder that the next process repairs: the chat is listed above the floor, and its record takes that revision', () => {
  const { accounts, files, clock } = setup(), logged = [];
  accounts.open('ann@example.com');
  const write = files.writeJsonDurable, crash = () => { throw Object.assign(new Error('the process stopped here'), { code: 'CRASH' }); };
  files.writeJsonDurable = (f, v) => (f === ANN + '/index.json' ? crash() : write(f, v));
  clock.tick(10);
  assert.throws(() => accounts.change(ANN, (idx, io) => { idx.rev = T0 + 10; idx.chats['chat-1'] = T0 + 10; io.write(io.chatFile('chat-1'), headAt(T0 + 10, chatData('chat-1'))); }), /stopped here/);
  files.writeJsonDurable = write;
  assert.deepEqual(indexOf(files), { rev: T0, chats: {}, deleted: {} }, 'the record is written, the index is not');
  assert.equal(files.disk.get(ANN + '/chats/chat-1.json').rev, T0 + 10);
  clock.tick(10);
  const next = createAccounts({ dir: '/data/users', files, now: clock.now, log: (...a) => logged.push(a.join(' ')) });
  next.open('ann@example.com');
  assert.deepEqual(indexOf(files), { rev: T0 + 21, chats: { 'chat-1': T0 + 21 }, deleted: {} });
  assert.deepEqual(files.disk.get(ANN + '/chats/chat-1.json'), { ...headAt(T0 + 10, chatData('chat-1')), rev: T0 + 21, hist: [[T0 + 10, 'w' + (T0 + 10)]] });
  assert.match(logged.join('\n'), /listed chat-1 at 1700000000021, its file at 1700000000010/);
});

test('a crash between the move to the trash and the index write: the next process finishes the delete', () => {
  const { accounts, files, clock } = setup();
  files.disk.set(ANN + '/index.json', { chats: { 'chat-1': T0 - 50 }, deleted: {} }); files.disk.set(ANN + '/chats/chat-1.json', headAt(T0 - 50, chatData('chat-1')));
  accounts.open('ann@example.com');
  const write = files.writeJsonDurable;
  files.writeJsonDurable = (f, v) => { if (f === ANN + '/index.json') throw new Error('the process stopped here'); write(f, v); };
  assert.throws(() => accounts.change(ANN, (idx, io) => { io.moveToTrash({ name: `chat-1@${T0 - 50}`, id: 'chat-1', rev: T0 - 50, at: T0, by: 'p1:tab-a' }); idx.rev = T0 + 1; delete idx.chats['chat-1']; idx.deleted['chat-1'] = T0 + 1; }), /stopped/);
  files.writeJsonDurable = write;
  assert.deepEqual(indexOf(files).chats, { 'chat-1': T0 - 50 }); assert.equal(files.disk.has(ANN + '/chats/chat-1.json'), false);
  clock.tick(100);
  createAccounts({ dir: '/data/users', files, now: clock.now }).open('ann@example.com');
  assert.deepEqual(indexOf(files), { rev: T0 + 101, chats: {}, deleted: { 'chat-1': T0 + 101 } }, 'a tombstone after the floor');
  assert.deepEqual(files.disk.get(ANN + `/trash/chat-1@${T0 - 50}.json`).by, 'p1:tab-a');
});

test('a change that failed while writing makes the same process repair the account again at its next request', () => {
  const { accounts, files, clock } = setup();
  accounts.open('ann@example.com');
  const write = files.writeJsonDurable;
  files.writeJsonDurable = (f, v) => { if (f === ANN + '/index.json') throw new Error('EIO: i/o error, write'); write(f, v); };
  assert.throws(() => accounts.change(ANN, (idx, io) => { idx.rev = T0 + 1; idx.chats['chat-1'] = T0 + 1; io.write(io.chatFile('chat-1'), headAt(T0 + 1, chatData('chat-1'))); }), /EIO/);
  files.writeJsonDurable = write; clock.tick(5);
  assert.deepEqual(accounts.open('ann@example.com').idx, { rev: T0 + 6, chats: { 'chat-1': T0 + 6 }, deleted: {} });
  const writes = indexWrites(files); accounts.open('ann@example.com'); assert.equal(indexWrites(files), writes);
  // a change whose fn threw wrote nothing, so nothing needs repairing
  assert.throws(() => accounts.change(ANN, () => { throw new Error('no'); }), /no/);
  accounts.open('ann@example.com'); assert.equal(indexWrites(files), writes);
});

test('the repair does what repairPlan says: an interrupted delete goes to the trash, a missing file is no delete, and each step is logged', () => {
  const logged = [], { accounts, files } = setup({ log: (...a) => logged.push(a.join(' ')) });
  files.disk.set(ANN + '/index.json', { chats: { 'chat-ok': 100, 'chat-lost': 160, 'chat-trashed': 170 }, deleted: { 'chat-late': 250, 'chat-back': 200 } });
  files.disk.set(ANN + '/chats/chat-ok.json', { rev: 100, data: chatData('chat-ok') });
  files.disk.set(ANN + '/chats/chat-late.json', { rev: 150, data: chatData('chat-late') });
  files.disk.set(ANN + '/chats/chat-back.json', headAt(300, chatData('chat-back')));
  files.disk.set(ANN + '/chats/chat-bad.json', 'no record');
  files.disk.set(ANN + '/chats/chat-ok.json.4242.1700000000000.tmp', { rev: 999, data: {} });      // left by a write that stopped: no record
  files.disk.set(ANN + '/chats/chat.v2.json', { rev: 120, data: {} });      // a name that is no id: no route reads or writes it, so it is no chat
  files.disk.set(ANN + '/trash/chat-trashed@170.json', { at: 1, by: 'p1:tab-0', rec: { rev: 170, data: chatData('chat-trashed') } });
  accounts.open('ann@example.com');
  assert.deepEqual(indexOf(files), { rev: T0 + 2, chats: { 'chat-ok': 100, 'chat-back': T0 + 1 }, deleted: { 'chat-late': 250, 'chat-trashed': T0 + 2 } });
  assert.equal(files.disk.get(ANN + '/chats/chat-back.json').rev, T0 + 1, 'the record takes the revision the index lists');
  assert.deepEqual(files.disk.get(ANN + '/trash/chat-late@150.json'), { at: T0, by: 'repair', k: '', rec: { rev: 150, data: chatData('chat-late') } });
  assert.equal(files.disk.has(ANN + '/chats/chat-late.json'), false); assert.equal(files.disk.get(ANN + '/chats/chat-bad.json'), 'no record');
  const lines = logged.join('\n');
  for (const line of [/lost chat-lost/, /trashed chat-late@150/, /restored chat-back at 1700000000001, its file at 300/, /deleted chat-trashed at 1700000000002/, /unreadable chat-bad/]) assert.match(lines, line);
  assert.ok(logged.every(l => l.includes(path.basename(ANN))), 'each line names the account folder');
});

test('a repair that the disk refuses keeps nobody from their chats: it is logged, and tried again by a request a minute later', () => {
  const logged = [], { accounts, files, clock } = setup({ log: (...a) => logged.push(a.join(' ')) }), write = files.writeJsonDurable;
  files.disk.set(ANN + '/index.json', { chats: { 'chat-1': 5 }, deleted: {} }); files.disk.set(ANN + '/chats/chat-1.json', { rev: 5, data: chatData('chat-1') });
  const tried = fullDurable(files);
  assert.deepEqual(accounts.open('ann@example.com').idx, { chats: { 'chat-1': 5 }, deleted: {} }, 'the index as it is');
  assert.equal(tried.n, 1); assert.match(logged.join('\n'), /repair[\s\S]*ENOSPC/);
  accounts.open('ann@example.com'); assert.equal(tried.n, 1, 'not at once');
  clock.tick(60000); accounts.open('ann@example.com'); assert.equal(tried.n, 2, 'tried again a minute later');
  assert.throws(() => accounts.change(ANN, () => { throw new Error('fn ran'); }), /ENOSPC/, 'a change does not run on an account that could not be repaired');
  files.writeJsonDurable = write; clock.tick(60000);
  assert.deepEqual(accounts.open('ann@example.com').idx, { rev: T0 + 120000, chats: { 'chat-1': 5 }, deleted: {} });
});

test('a repair that stops while it reads the folder is tried again a minute later as well', () => {
  const logged = [], { accounts, files, clock } = setup({ log: (...a) => logged.push(a.join(' ')) }), readHead = files.readHead, revOf = files.revOf, tried = { n: 0 };
  files.disk.set(ANN + '/index.json', { chats: { 'chat-1': 5 }, deleted: {} }); files.disk.set(ANN + '/chats/chat-1.json', { rev: 5, data: chatData('chat-1') });
  files.readHead = files.revOf = () => { tried.n++; throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' }); };
  assert.deepEqual(accounts.open('ann@example.com').idx, { chats: { 'chat-1': 5 }, deleted: {} }, 'the index as it is');
  assert.match(logged.join('\n'), /repair[\s\S]*EIO/);
  accounts.open('ann@example.com'); assert.equal(tried.n, 1, 'not at once');
  clock.tick(60000); accounts.open('ann@example.com'); assert.equal(tried.n, 2, 'tried again a minute later');
  Object.assign(files, { readHead, revOf }); clock.tick(60000);
  assert.deepEqual(accounts.open('ann@example.com').idx, { rev: T0 + 120000, chats: { 'chat-1': 5 }, deleted: {} });
});

test('fakeChange (fakes.js) makes the same steps as change, without the repair: a test sees only what its own change wrote', () => {
  const fn = (idx, io) => {
    io.writeProposal({ pid: 'p-1', kind: 'del', id: 'chat-old' }); io.moveToTrash({ name: 'chat-old@5', id: 'chat-old', rev: 5, at: T0, by: 'p1:t' });
    io.write(io.chatFile('chat-new'), headAt(T0 + 1, chatData('chat-new'))); io.removeProposal('p-0');
    idx.rev = T0 + 2; idx.chats['chat-new'] = T0 + 1; delete idx.chats['chat-old']; idx.deleted['chat-old'] = T0 + 2;
    return 'answer';
  };
  const seed = files => { files.disk.set(ANN + '/index.json', { rev: T0, chats: { 'chat-old': 5 }, deleted: {} }); files.disk.set(ANN + '/chats/chat-old.json', headAt(5, chatData('chat-old'))); files.disk.set(ANN + '/legacy/p-0.json', { pid: 'p-0' }); };
  const real = setup(); seed(real.files); real.accounts.open('ann@example.com'); real.files.log.length = 0;
  const fake = fakeFiles(); seed(fake);
  assert.equal(real.accounts.change(ANN, fn), 'answer'); assert.equal(fakeChange(fake)(ANN, fn), 'answer');
  assert.deepEqual(fake.log, real.files.log);
  const inAnn = files => new Map([...files.disk].filter(([f]) => f.startsWith(ANN + '/') && !f.endsWith('/meta.json')));
  assert.deepEqual(inAnn(fake), inAnn(real.files));
  // and without a repair: a listed chat without its file stays listed
  const bare = fakeFiles(); bare.disk.set('/users/ann/index.json', { chats: { 'chat-x': 3 }, deleted: {} });
  assert.deepEqual(fakeAccount(bare).change(idx => idx), { chats: { 'chat-x': 3 }, deleted: {} }); assert.deepEqual(bare.log, []);
  assert.throws(() => fakeAccount(bare).change(async () => {}), TypeError);
});

test('a data folder given as a relative path (DATA_DIR=./data, as the README runs it by hand) takes the changes of its accounts', () => {
  const clock = fakeClock(T0), files = fakeFiles(), accounts = createAccounts({ dir: 'data/users', files, now: clock.now });
  const a = accounts.open('ann@example.com');
  assert.equal(path.isAbsolute(a.dir), false);
  a.change((idx, io) => { io.write(io.chatFile('chat-1'), headAt(T0 + 1, chatData('chat-1'))); idx.rev = T0 + 1; idx.chats['chat-1'] = T0 + 1; });
  assert.equal(files.disk.get(a.dir + '/chats/chat-1.json').rev, T0 + 1); assert.deepEqual(files.disk.get(a.dir + '/index.json').chats, { 'chat-1': T0 + 1 });
  assert.throws(() => a.change((idx, io) => io.write('data/users/other/chats/x.json', {})), TypeError);
  assert.throws(() => a.change((idx, io) => io.write(path.resolve(a.dir, '..', 'x.json'), {})), TypeError);
});

/* ---------------- what the checkers of part A found (deploy-safety) ---------------- */

test('io.renumber gives a chat file another revision and keeps its data; it is written with the records, before the trash moves and the index', () => {
  const { accounts, files } = setup();
  files.disk.set(ANN + '/index.json', { chats: { 'chat-old': 5, 'chat-a': 7 }, deleted: {} });
  files.disk.set(ANN + '/chats/chat-old.json', headAt(5, chatData('chat-old'))); files.disk.set(ANN + '/chats/chat-a.json', { rev: 7, data: chatData('chat-a') });
  accounts.open('ann@example.com'); files.log.length = 0;
  accounts.change(ANN, (idx, io) => {
    io.moveToTrash({ name: 'chat-old@5', id: 'chat-old', rev: 5, at: T0, by: 'p1:tab-b' });
    io.renumber({ id: 'chat-a', rev: T0 + 1 });
    idx.rev = T0 + 2; idx.chats['chat-a'] = T0 + 1; delete idx.chats['chat-old']; idx.deleted['chat-old'] = T0 + 2;
  });
  assert.deepEqual(files.log, [['write', ANN + '/chats/chat-a.json'], ['write', ANN + '/trash/chat-old@5.json'], ['remove', ANN + '/chats/chat-old.json'], ['write', ANN + '/index.json']]);
  assert.deepEqual(files.disk.get(ANN + '/chats/chat-a.json'), { rev: T0 + 1, hist: [[7, '']], data: chatData('chat-a') });
  assert.throws(() => accounts.change(ANN, (idx, io) => io.renumber({ id: '../x', rev: T0 + 3 })), TypeError);
  assert.throws(() => accounts.change(ANN, (idx, io) => io.renumber({ id: 'chat-a', rev: 'soon' })), TypeError);
});

test('a chat the repair lists again reaches a device whose cursor is above its file\'s revision: index and record take a revision above the floor, the data stays as it was, and the next start repairs nothing', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-relist-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const clock = fakeClock(T0), files = createFiles({ now: clock.now, pid: 4242 }), logged = [], log = (...a) => logged.push(a.join(' '));
  const dir = path.join(root, path.basename(ANN)), put = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
  // What POST /batch's race (ae05fb5) leaves: both chats answered as saved and on disk, chat-2 missing from the index.
  // Then another device synced: its cursor (a clock reading) is above both files' revisions.
  const dataText = JSON.stringify(chatData('chat-2', 'a "quoted" {brace} é 😀'));
  put('index.json', JSON.stringify({ chats: { 'chat-1': T0 - 30 }, deleted: {} }));
  put('chats/chat-1.json', JSON.stringify({ rev: T0 - 30, data: chatData('chat-1') })); put('chats/chat-2.json', `{"rev":${T0 - 20},"data":${dataText}}`);
  const cursor = T0 - 10;
  clock.tick(1000);
  const a = createAccounts({ dir: root, files, now: clock.now, log }).open('ann@example.com');
  assert.deepEqual(Object.keys(a.idx.chats).filter(id => a.idx.chats[id] > cursor), ['chat-2'], 'GET /sync?since=<cursor> sends it');
  const rev = a.idx.chats['chat-2'], text = fs.readFileSync(path.join(dir, 'chats/chat-2.json'), 'utf8');
  assert.ok(rev > T0 + 999, 'above the floor: ' + rev);
  assert.equal(text, `{"rev":${rev},"hist":[[${T0 - 20},""]],"data":${dataText}}`, 'the record has the revision the index lists, and its data text as it was');
  assert.equal(a.idx.chats['chat-1'], T0 - 30, 'a chat listed at its file\'s revision stays');
  assert.match(logged.join('\n'), new RegExp(`listed chat-2 at ${rev}, its file at ${T0 - 20}`));
  // the next start finds nothing to put right
  logged.length = 0; clock.tick(1000);
  const b = createAccounts({ dir: root, files, now: clock.now, log }).open('ann@example.com');
  assert.deepEqual(b.idx.chats, a.idx.chats); assert.deepEqual(logged, []);
  assert.equal(fs.readFileSync(path.join(dir, 'chats/chat-2.json'), 'utf8'), text);
});

test('the repair at the first request reads only the start and the end of a chat listed at its file\'s revision: a folder of large chats is not read whole, and what needs a repair still is', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-firstread-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const clock = fakeClock(T0), files = createFiles({ now: clock.now, pid: 4242 }), logged = [];
  const dir = path.join(root, path.basename(ANN)), chats = path.join(dir, 'chats'), MB2 = 'x'.repeat(2 * 1024 * 1024);
  fs.mkdirSync(chats, { recursive: true });
  const idx = { chats: {}, deleted: {} };
  for (let i = 1; i <= 3; i++) { fs.writeFileSync(path.join(chats, `chat-${i}.json`), JSON.stringify({ rev: T0 - 100 + i, data: chatData('chat-' + i, MB2) })); idx.chats['chat-' + i] = T0 - 100 + i; }
  fs.writeFileSync(path.join(chats, 'chat-cut.json'), JSON.stringify({ rev: T0 - 50, data: chatData('chat-cut', MB2) }).slice(0, 1e6)); idx.chats['chat-cut'] = T0 - 40;
  fs.writeFileSync(path.join(chats, 'chat-new.json'), JSON.stringify({ rev: T0 - 30, data: chatData('chat-new', MB2) }));      // not listed
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(idx));
  const seen = { bytes: new Map(), whole: [] }, readSync = fs.readSync, readFileSync = fs.readFileSync, openSync = fs.openSync, fdName = new Map();
  t.mock.method(fs, 'openSync', (f, ...a) => { const fd = openSync(f, ...a); fdName.set(fd, path.basename(String(f))); return fd; });
  t.mock.method(fs, 'readSync', (fd, ...a) => { const n = readSync(fd, ...a), name = fdName.get(fd); seen.bytes.set(name, (seen.bytes.get(name) || 0) + n); return n; });
  t.mock.method(fs, 'readFileSync', (f, ...a) => { seen.whole.push(path.basename(String(f))); return readFileSync(f, ...a); });
  let a;
  try { a = createAccounts({ dir: root, files, now: clock.now, log: (...l) => logged.push(l.join(' ')) }).open('ann@example.com'); } finally { t.mock.restoreAll(); }
  for (let i = 1; i <= 3; i++) assert.ok((seen.bytes.get(`chat-${i}.json`) || 0) <= 65536 + 64, `chat-${i}: ${seen.bytes.get(`chat-${i}.json`)} bytes`);
  assert.deepEqual(seen.whole.filter(n => /^chat-\d\.json$/.test(n)), [], 'no chat listed at its revision is read whole');
  // what needs a repair is read whole and handled as before: the cut-off one is left alone, the new one is listed
  assert.equal(a.idx.chats['chat-cut'], T0 - 40); assert.match(logged.join('\n'), /unreadable chat-cut/);
  assert.ok(a.idx.chats['chat-new'] > T0); assert.match(logged.join('\n'), /listed chat-new/);
  for (let i = 1; i <= 3; i++) assert.equal(a.idx.chats['chat-' + i], T0 - 100 + i);
});

test('a repair the disk refuses is tried again a minute later, not at every request: the reads in between are not held up by it, nor is the log filled; a change still repairs first', () => {
  const logged = [], { accounts, files, clock } = setup({ log: (...a) => logged.push(a.join(' ')) }), write = { json: files.writeJsonDurable, text: files.writeTextDurable, remove: files.removeDurable };
  files.disk.set(ANN + '/index.json', { chats: { 'chat-1': 5 }, deleted: {} }); files.disk.set(ANN + '/chats/chat-1.json', { rev: 5, data: chatData('chat-1') });
  files.disk.set(ANN + '/chats/chat-2.json', { rev: 6, data: chatData('chat-2') });      // not listed: the repair has work
  const tried = fullDurable(files), reads = { n: 0 }, revOf = files.revOf;
  files.revOf = f => { if (f.includes('/chats/')) reads.n++; return revOf(f); };
  for (let i = 0; i < 3; i++) { assert.deepEqual(accounts.open('ann@example.com').idx, { chats: { 'chat-1': 5 }, deleted: {} }); clock.tick(1000); }
  assert.equal(tried.n, 1, 'the repair ran once, at the first request'); assert.equal(reads.n, 2, 'its two chats were read once');
  assert.equal(logged.filter(l => /repair/.test(l)).length, 1, 'and logged once');
  clock.tick(57000);      // a minute after the first try
  accounts.open('ann@example.com'); assert.equal(tried.n, 2, 'tried again a minute later'); assert.equal(logged.filter(l => /repair/.test(l)).length, 2);
  assert.throws(() => accounts.change(ANN, () => { throw new Error('fn ran'); }), /ENOSPC/, 'a change repairs first, also inside that minute, and does not run when it cannot');
  assert.equal(tried.n, 3);
  Object.assign(files, { writeJsonDurable: write.json, writeTextDurable: write.text, removeDurable: write.remove });
  clock.tick(1000);
  assert.equal(accounts.change(ANN, idx => idx.chats['chat-2']), T0 + 61001, 'the disk takes writes again: the change repairs (chat-2 listed above the floor of its clock), then runs');
  assert.deepEqual(accounts.open('ann@example.com').idx.chats, { 'chat-1': 5, 'chat-2': T0 + 61001 });
});

test('the repair removes the temporary files a write left when the server was stopped in its middle: those of another process, and those from before this one started (in Docker every start is pid 1); never one of this process, nor a file of a folder it does not look in', () => {
  const logged = [], { accounts, files } = setup({ log: (...a) => logged.push(a.join(' ')), pid: 1, started: T0 });
  files.disk.set(ANN + '/index.json', { rev: T0 - 10, chats: { 'chat-1': 5 }, deleted: {} }); files.disk.set(ANN + '/chats/chat-1.json', { rev: 5, data: chatData('chat-1') });
  const left = ['index.json.4242.1699999999000.tmp', 'settings.json.4242.1699999990000.tmp', 'chats/chat-1.json.4242.1699999999000.tmp',
    'trash/chat-0@3.json.1.1699999999999.tmp', 'legacy/p-0.json.77.1700000000000.tmp'];
  const kept = ['chats/chat-1.json.1.1700000000000.tmp', 'kb/notes.md.4242.1699999999000.tmp', 'chats/chat-1.json.tmp', 'chats/x.4242.tmp', 'sandbox-log.jsonl'];
  for (const f of [...left, ...kept]) files.disk.set(ANN + '/' + f, { half: true });
  assert.deepEqual(accounts.open('ann@example.com').idx, { rev: T0, chats: { 'chat-1': 5 }, deleted: {} });
  for (const f of left) assert.equal(files.disk.has(ANN + '/' + f), false, f + ' is removed');
  for (const f of kept) assert.equal(files.disk.has(ANN + '/' + f), true, f + ' stays');
  const removed = logged.filter(l => /removed a leftover/.test(l));
  assert.equal(removed.length, left.length, removed.join('\n'));
  assert.ok(removed.some(l => l.includes('removed a leftover chats/chat-1.json.4242.1699999999000.tmp')), removed.join('\n'));
});

test('a write the server was killed in (kill -9, between its temporary file and the rename) leaves the record as it was, and the next start takes the temporary file away; also when that start has the same pid', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-leftover-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, path.basename(ANN)), chat = path.join(dir, 'chats', 'chat-1.json');
  const files = createFiles({ now: Date.now, pid: process.pid });
  files.writeJsonDurable(chat, { rev: 5, data: chatData('chat-1') }); files.writeJsonDurable(path.join(dir, 'index.json'), { chats: { 'chat-1': 5 }, deleted: {} });
  const killedIn = () => {
    const r = require('child_process').spawnSync(process.execPath, ['-e', `
      const fs = require('fs'), createFiles = require(process.argv[1]);
      fs.renameSync = () => process.kill(process.pid, 'SIGKILL');      // killed after the temporary file is written and fsynced
      createFiles({ now: Date.now, pid: process.pid }).writeJsonDurable(process.argv[2], { rev: 99, data: { id: 'chat-1', title: 'never saved' } });`,
    require.resolve('../../lib/files'), chat], { encoding: 'utf8' });
    assert.equal(r.signal, 'SIGKILL', r.stderr);
    const tmps = fs.readdirSync(path.dirname(chat)).filter(n => n.endsWith('.tmp'));
    assert.equal(tmps.length, 1); assert.match(tmps[0], new RegExp(`^chat-1\\.json\\.${r.pid}\\.\\d+\\.tmp$`));
    return { pid: r.pid, tmp: tmps[0] };
  };
  const start = (pid, logged) => createAccounts({ dir: root, files: createFiles({ now: Date.now, pid }), now: Date.now, pid, log: (...a) => logged.push(a.join(' ')) }).open('ann@example.com');
  let killed = killedIn(), logged = [];
  start(process.pid, logged);
  assert.deepEqual(fs.readdirSync(path.dirname(chat)), ['chat-1.json'], 'the temporary file is gone');
  assert.equal(JSON.parse(fs.readFileSync(chat, 'utf8')).rev, 5, 'the record is the one before the write');
  assert.match(logged.join('\n'), new RegExp('removed a leftover chats/' + killed.tmp.replace(/\./g, '\\.')));
  // the start after the next kill has the pid of the one that was killed (as pid 1 in a container)
  killed = killedIn(); logged = [];
  start(killed.pid, logged);
  assert.deepEqual(fs.readdirSync(path.dirname(chat)), ['chat-1.json']); assert.match(logged.join('\n'), /removed a leftover/);
});

test('a leftover the disk does not let go of is logged and stays; the repair goes on', () => {
  const logged = [], { accounts, files } = setup({ log: (...a) => logged.push(a.join(' ')), pid: 1, started: T0 }), remove = files.removeDurable;
  files.disk.set(ANN + '/index.json', { chats: { 'chat-1': 5 }, deleted: {} }); files.disk.set(ANN + '/chats/chat-1.json', { rev: 5, data: chatData('chat-1') });
  const stuck = ANN + '/chats/chat-1.json.4242.1699999999000.tmp', gone = ANN + '/legacy/p-0.json.4242.1699999999000.tmp';
  files.disk.set(stuck, { half: true }); files.disk.set(gone, { half: true });
  files.removeDurable = f => { if (f === stuck) throw Object.assign(new Error('EACCES: permission denied, unlink'), { code: 'EACCES' }); return remove(f); };
  assert.deepEqual(accounts.open('ann@example.com').idx, { rev: T0, chats: { 'chat-1': 5 }, deleted: {} }, 'repaired all the same');
  assert.equal(files.disk.has(stuck), true); assert.equal(files.disk.has(gone), false);
  assert.match(logged.join('\n'), /a leftover chats\/chat-1\.json\.4242\.1699999999000\.tmp could not be removed: EACCES/);
});

test('a chat whose first and last bytes look right but whose middle is broken is read whole by the repair: unlisted, it stays unlisted; listed and deleted, it is not moved to the trash', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-broken-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const clock = fakeClock(T0), files = createFiles({ now: clock.now, pid: 4242 }), logged = [];
  const dir = path.join(root, path.basename(ANN)), chats = path.join(dir, 'chats');
  fs.mkdirSync(chats, { recursive: true });
  // one closing brace is missing in the middle: it begins with its rev and ends in '}}', and is no record
  const broken = rev => `{"rev":${rev},"data":{"id":"x","messages":[{"role":"user","content":"${'z'.repeat(200000)}"}],"meta":{"a":1}}`;
  fs.writeFileSync(path.join(chats, 'chat-new.json'), broken(T0 - 30));
  fs.writeFileSync(path.join(chats, 'chat-gone.json'), broken(T0 - 20));
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ chats: { 'chat-gone': T0 - 20 }, deleted: { 'chat-gone': T0 - 10 } }));
  assert.equal(files.revOf(path.join(chats, 'chat-new.json')), T0 - 30, 'its first and last bytes tell a revision');
  assert.equal(files.readHead(path.join(chats, 'chat-new.json')), null, 'read whole, it is no record');
  const a = createAccounts({ dir: root, files, now: clock.now, log: (...l) => logged.push(l.join(' ')) }).open('ann@example.com');
  assert.match(logged.join('\n'), /unreadable chat-gone/); assert.match(logged.join('\n'), /unreadable chat-new/);
  assert.equal(a.idx.chats['chat-new'], undefined, 'not listed');
  assert.deepEqual(fs.readdirSync(chats).sort(), ['chat-gone.json', 'chat-new.json'], 'nothing moved');
  assert.equal(fs.existsSync(path.join(dir, 'trash')), false, 'no trash entry with a broken record in it');
  assert.equal(fs.readFileSync(path.join(chats, 'chat-new.json'), 'utf8'), broken(T0 - 30), 'and nothing rewritten');
});

test('an account read before another request changed its index takes the new one with reload(), and saveIdx writes the index it holds then', () => {
  const { accounts, files } = setup();
  files.disk.set(ANN + '/index.json', { rev: T0, chats: { 'chat-1': 5 }, deleted: {} }); files.disk.set(ANN + '/chats/chat-1.json', { rev: 5, data: chatData('chat-1') });
  const a = accounts.open('ann@example.com'), b = accounts.open('ann@example.com');      // as two requests that came in together
  assert.deepEqual(a.idx.chats, { 'chat-1': 5 }, 'read when it is first asked for');
  b.idx.chats['chat-2'] = 6; b.saveIdx();
  assert.equal(a.idx.chats['chat-2'], undefined, 'a holds the index as it read it');
  assert.deepEqual(a.reload(), indexOf(files)); assert.equal(a.idx.chats['chat-2'], 6);
  a.idx.chats['chat-3'] = 7; a.saveIdx();
  assert.deepEqual(indexOf(files).chats, { 'chat-1': 5, 'chat-2': 6, 'chat-3': 7 });
});

/* ---------------- a read or a listing the disk refuses for one moment (EMFILE, EIO): never an empty account ---------------- */
const refused = (code, what) => Object.assign(new Error(`${code}: injected, ${what}`), { code });

test('an index the disk cannot read for one moment (EMFILE) fails the change before fn runs: index.json stays byte for byte, and the next change keeps every tombstone, listing and the counter', () => {
  const { accounts, files, clock } = setup();
  const kept = { rev: T0 + 9, chats: { 'chat-one': T0 + 1, 'chat-two': T0 + 2 }, deleted: { 'chat-three': T0 + 9 }, p0: 'closed', oldSeen: T0 - 5 };
  files.disk.set(ANN + '/index.json', kept);
  files.disk.set(ANN + '/chats/chat-one.json', headAt(T0 + 1, chatData('chat-one'))); files.disk.set(ANN + '/chats/chat-two.json', headAt(T0 + 2, chatData('chat-two')));
  accounts.open('ann@example.com');
  const before = JSON.stringify(indexOf(files)), readJsonIfThere = files.readJsonIfThere;
  let once = true, ran = false;
  files.readJsonIfThere = f => { if (once && f === ANN + '/index.json') { once = false; throw refused('EMFILE', f); } return readJsonIfThere(f); };
  clock.tick(5);
  assert.throws(() => accounts.change(ANN, (idx, io) => { ran = true; idx.rev = T0 + 10; idx.chats['chat-four'] = T0 + 10; io.write(io.chatFile('chat-four'), headAt(T0 + 10, chatData('chat-four'))); }), /EMFILE/);
  assert.equal(ran, false, 'fn did not run');
  assert.equal(JSON.stringify(indexOf(files)), before, 'index.json is as it was');
  assert.equal(files.disk.has(ANN + '/chats/chat-four.json'), false, 'and no record was written');
  const seen = accounts.change(ANN, idx => JSON.parse(JSON.stringify(idx)));
  assert.deepEqual(seen, kept, 'the next change reads every tombstone, listing, p0, oldSeen and the counter');
});

test('an index the disk cannot read for one moment: the account\'s index is not read as empty either (at().idx throws, so a pull answers 500), and is read once the disk lets it', () => {
  const { accounts, files } = setup();
  files.disk.set(ANN + '/index.json', { rev: T0 + 9, chats: { 'chat-one': T0 + 1 }, deleted: { 'chat-three': T0 + 9 } });
  files.disk.set(ANN + '/chats/chat-one.json', headAt(T0 + 1, chatData('chat-one')));
  accounts.open('ann@example.com');
  const readJsonIfThere = files.readJsonIfThere;
  files.readJsonIfThere = f => { if (f === ANN + '/index.json') throw refused('EIO', f); return readJsonIfThere(f); };
  const a = accounts.open('ann@example.com');
  assert.throws(() => a.idx, /EIO/);
  files.readJsonIfThere = readJsonIfThere;
  assert.deepEqual(accounts.open('ann@example.com').idx.deleted, { 'chat-three': T0 + 9 });
});

test('a damaged index (no JSON) is put aside as index.json.broken-<ms> and logged at the first request; the index is built again from the files, and the tombstones from the trash, so a deleted chat stays deleted', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-broken-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const clock = fakeClock(T0), files = createFiles({ now: clock.now, pid: 4242 }), logged = [];
  const dir = path.join(root, path.basename(ANN)), put = (f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
  put('chats/chat-one.json', JSON.stringify(headAt(T0 - 30, chatData('chat-one'))));
  put(`trash/chat-gone@${T0 - 50}.json`, JSON.stringify({ at: T0 - 40, by: 'p1:tab-a', k: '', rec: headAt(T0 - 50, chatData('chat-gone')) }));
  put('index.json', '{"rev":' + (T0 - 20) + ',"chats":{"chat-one":' + (T0 - 30) + '},"deleted":{"chat-gone":' + (T0 - 40));      // cut off
  const a = createAccounts({ dir: root, files, now: clock.now, log: (...l) => logged.push(l.join(' ')) }).open('ann@example.com');
  assert.deepEqual(fs.readdirSync(dir).filter(n => n.startsWith('index.json.broken-')), [`index.json.broken-${T0}`], 'put aside, not lost');
  assert.match(logged.join('\n'), /its index could not be read .*put aside as index\.json\.broken-/);
  assert.deepEqual(Object.keys(a.idx.chats), ['chat-one'], 'listed again from its file');
  assert.ok(a.idx.deleted['chat-gone'] > T0 - 20, 'a tombstone from the trash: ' + JSON.stringify(a.idx.deleted));
  assert.match(logged.join('\n'), /deleted chat-gone at \d+, the index was lost: its file is in the trash as chat-gone@/);
  assert.ok(a.idx.rev >= T0, 'the counter at least the clock');
});

test('a listing of chats/ the disk refuses for one moment fails the repair at the first request: nothing is written, it is logged, and a request after retryMs repairs with every chat still listed', () => {
  const logged = [], { accounts, files, clock } = setup({ log: (...a) => logged.push(a.join(' ')) });
  files.disk.set(ANN + '/index.json', { rev: T0, chats: { 'chat-one': T0 - 2, 'chat-two': T0 - 1 }, deleted: {} });
  files.disk.set(ANN + '/chats/chat-one.json', headAt(T0 - 2, chatData('chat-one'))); files.disk.set(ANN + '/chats/chat-two.json', headAt(T0 - 1, chatData('chat-two')));
  files.disk.set(ANN + '/chats/chat-three.json', headAt(T0 - 3, chatData('chat-three')));      // not listed: the repair has work
  const namesStrict = files.namesStrict;
  let once = true;
  files.namesStrict = dir => { if (once && dir === ANN + '/chats') { once = false; throw refused('EMFILE', dir); } return namesStrict(dir); };
  files.log.length = 0;
  accounts.open('ann@example.com');
  assert.deepEqual(files.log, [], 'nothing is written');
  assert.deepEqual(indexOf(files).chats, { 'chat-one': T0 - 2, 'chat-two': T0 - 1 }, 'no chat is unlisted as lost');
  assert.match(logged.join('\n'), /repair[\s\S]*EMFILE/); assert.doesNotMatch(logged.join('\n'), /lost chat-/);
  clock.tick(60000);
  const a = accounts.open('ann@example.com');
  assert.deepEqual(Object.keys(a.idx.chats).sort(), ['chat-one', 'chat-three', 'chat-two']);
  // the same for a change within the minute: it repairs first, and goes on only once the listing works
  const b = setup(), names = b.files.namesStrict;
  b.files.disk.set(ANN + '/index.json', { rev: T0, chats: { 'chat-one': T0 - 2 }, deleted: {} }); b.files.disk.set(ANN + '/chats/chat-one.json', headAt(T0 - 2, chatData('chat-one')));
  b.files.namesStrict = dir => { if (dir === ANN + '/chats') throw refused('EMFILE', dir); return names(dir); };
  let ran = false;
  assert.throws(() => b.accounts.change(ANN, () => { ran = true; }), /EMFILE/);
  assert.equal(ran, false); assert.deepEqual(indexOf(b.files).chats, { 'chat-one': T0 - 2 });
});

test('a listing of trash/ the disk refuses for one moment fails the repair of an interrupted delete: no chat is logged lost, and the tombstone is written once the listing works', () => {
  const logged = [], { accounts, files, clock } = setup({ log: (...a) => logged.push(a.join(' ')) });
  // the crash state of an interrupted delete: the trash entry is written, the record removed, the index not written
  files.disk.set(ANN + '/index.json', { rev: T0 - 1, chats: { 'chat-one': T0 - 1 }, deleted: {} });
  files.disk.set(ANN + `/trash/chat-one@${T0 - 1}.json`, { at: T0 - 1, by: 'p1:tab-a', k: '', rec: headAt(T0 - 1, chatData('chat-one')) });
  const namesStrict = files.namesStrict;
  let once = true;
  files.namesStrict = dir => { if (once && dir === ANN + '/trash') { once = false; throw refused('EIO', dir); } return namesStrict(dir); };
  accounts.open('ann@example.com');
  assert.deepEqual(indexOf(files), { rev: T0 - 1, chats: { 'chat-one': T0 - 1 }, deleted: {} }, 'nothing is written');
  assert.doesNotMatch(logged.join('\n'), /lost chat-one/);
  clock.tick(60000);
  assert.ok(accounts.open('ann@example.com').idx.deleted['chat-one'] > T0, 'the delete is finished');
  assert.match(logged.join('\n'), /deleted chat-one at \d+, its file is in the trash/);
});

test('a chat named __proto__ (or constructor) stays listed through the repair at the first request after a restart; one it lists again keeps its revision in the index', () => {
  const { files, clock } = setup();
  files.disk.set(ANN + '/index.json', { rev: T0, chats: JSON.parse(`{"__proto__":${T0 - 2},"constructor":${T0 - 1}}`), deleted: {} });
  files.disk.set(ANN + '/chats/__proto__.json', headAt(T0 - 2, chatData('__proto__'))); files.disk.set(ANN + '/chats/constructor.json', headAt(T0 - 1, chatData('constructor')));
  files.disk.set(ANN + '/chats/toString.json', headAt(T0 - 3, chatData('toString')));      // a file the index lacks
  const a = createAccounts({ dir: '/data/users', files, now: clock.now }).open('ann@example.com');
  const listed = Object.keys(indexOf(files).chats).sort();
  assert.deepEqual(listed, ['__proto__', 'constructor', 'toString']);
  assert.equal(Object.getOwnPropertyDescriptor(indexOf(files).chats, '__proto__').value, T0 - 2);
  assert.ok(indexOf(files).chats.toString > T0, 'listed above the floor');
  assert.deepEqual(Object.keys(a.idx.chats).sort(), listed);
  clock.tick(1000);
  createAccounts({ dir: '/data/users', files, now: clock.now }).open('ann@example.com');
  assert.deepEqual(Object.keys(indexOf(files).chats).sort(), listed, 'and after the next restart');
});

// Who a folder was made for, for the limit of a scheduled task on the site's key (server.js mayUse) and the owner's list
// of people: meta.json as it is, and its address. Nothing for a folder without one, or with one that holds no note.
test('metaOf and emailOf give what a folder was made for, and nothing for a folder without meta.json', () => {
  const { accounts, files } = setup(), dir = folderOf('ann@example.com');
  accounts.open('ann@example.com');
  assert.deepEqual(accounts.metaOf(dir), { email: 'ann@example.com', createdAt: '2023-11-14T22:13:20.000Z', seenAt: '2023-11-14' });
  assert.equal(accounts.emailOf(dir), 'ann@example.com');
  assert.equal(accounts.metaOf('/data/users/none'), null); assert.equal(accounts.emailOf('/data/users/none'), '');
  for (const kept of [[], 'text', 7, null]) {
    files.disk.set('/data/users/odd/meta.json', kept);
    assert.equal(accounts.metaOf('/data/users/odd'), null, JSON.stringify(kept)); assert.equal(accounts.emailOf('/data/users/odd'), '', JSON.stringify(kept));
  }
  files.disk.set('/data/users/odd/meta.json', { createdAt: '2023-11-14T22:13:20.000Z', email: 5 });
  assert.deepEqual(accounts.metaOf('/data/users/odd'), { createdAt: '2023-11-14T22:13:20.000Z', email: 5 }); assert.equal(accounts.emailOf('/data/users/odd'), '');
  assert.equal(files.disk.has('/data/users/none/meta.json'), false, 'nothing is written by a look');
});
