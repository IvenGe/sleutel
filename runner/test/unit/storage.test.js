'use strict';
// The kinds of storage a workspace can have (lib/storage.js): a table whose entries all answer the same questions.
const test = require('node:test');
const assert = require('node:assert/strict');
const createStorage = require('../../lib/storage');
const { hash } = require('../../lib/util');
const { fakeDocker, aSpec } = require('./fakes');

const NAME = 'sbx-0123456789abcdef0123', OWNER = 'aaaaaaaa1111';
function table({ MAX_DISK = 10240, free = 50000 } = {}) {
  const docker = fakeDocker(), asked = [];
  const stores = createStorage({ docker, freeMb: () => free, MAX_DISK,
    makeVolumes: async (...a) => { asked.push(['makeVolumes', ...a]); return 'what makeVolumes said'; },
    armDisk: async (...a) => { asked.push(['armDisk', ...a]); return 'what armDisk said'; } });
  return { docker, asked, stores };
}

test('the table has ram and disk, and every entry has the same members', () => {
  const { stores } = table();
  assert.deepEqual([...stores.keys()], ['ram', 'disk']);
  const members = entry => Object.keys(entry).sort().map(k => `${k}: ${Array.isArray(entry[k]) ? 'list' : typeof entry[k]}`);
  assert.deepEqual(members(stores.get('disk')), members(stores.get('ram')));
  assert.deepEqual(Object.keys(stores.get('ram')).sort(), ['arm', 'diskMb', 'env', 'fileMb', 'gen', 'make', 'mounts', 'refusal', 'tmpfs']);
});

test('memory can always be given, disk only when it is installed and not turned off', () => {
  assert.equal(table().stores.get('ram').refusal(), '');
  assert.equal(table().stores.get('disk').refusal(), '');
  assert.equal(table({ MAX_DISK: 0 }).stores.get('disk').refusal(), 'Workspaces on disk are turned off on this server.');
  assert.equal(table({ free: null }).stores.get('disk').refusal(), 'Workspaces on disk are not installed on this server. Run install.sh again.');
  assert.equal(table({ MAX_DISK: 0, free: null }).stores.get('ram').refusal(), '');
});

test('the disk limit of a workspace: nothing in memory, on disk what was asked for within what the server allows', () => {
  const { stores } = table(), ram = stores.get('ram'), disk = stores.get('disk');
  assert.deepEqual([ram.diskMb(5000), ram.diskMb(undefined)], [0, 0]);
  assert.deepEqual([disk.diskMb(5000), disk.diskMb(1), disk.diskMb(1e9), disk.diskMb(300.4)], [5000, 256, 10240, 300]);
  assert.deepEqual([disk.diskMb(undefined), disk.diskMb(''), disk.diskMb('lots')], [2048, 2048, 2048], 'nothing or nonsense: 2 GB');
  assert.equal(table({ MAX_DISK: 1000 }).stores.get('disk').diskMb(undefined), 1000, 'or less, when the server allows less');
});

test('what the commands of the user are told: with a workspace on disk, temporary files go to the disk too', () => {
  const { stores } = table();
  assert.deepEqual(stores.get('ram').env, []);
  assert.deepEqual(stores.get('disk').env, ['TMPDIR=/var/tmp']);
});

test('where the files are: RAM disks in memory, volumes named after the sandbox on disk', () => {
  const { stores } = table();
  assert.deepEqual(stores.get('ram').tmpfs(aSpec({ memMb: 768 })), { '/tmp': 'rw,exec,size=96m,mode=1777', '/workspace': 'rw,exec,size=384m,uid=1000,gid=1000,mode=755',
    '/home/sandbox': 'rw,exec,size=192m,uid=1000,gid=1000,mode=755' }, 'shares of the memory of the sandbox');
  assert.deepEqual(stores.get('ram').mounts(NAME), {});
  assert.deepEqual(stores.get('disk').tmpfs(aSpec({ memMb: 768 })), { '/tmp': 'rw,exec,size=192m,mode=1777' }, 'only /tmp is in memory');
  assert.deepEqual(stores.get('disk').mounts(NAME), { Mounts: [{ Type: 'volume', Source: `${NAME}-ws`, Target: '/workspace' }, { Type: 'volume', Source: `${NAME}-home`, Target: '/home/sandbox' },
    { Type: 'volume', Target: '/var/tmp', VolumeOptions: { Labels: { 'sleutel.tmp': '1' } } }] });
});

test('the largest file: 512 MB in memory, on disk the disk limit of the workspace up to 4 GB', () => {
  const { stores } = table();
  assert.equal(stores.get('ram').fileMb(aSpec()), 512);
  assert.deepEqual([stores.get('disk').fileMb(aSpec({ diskMb: 3000 })), stores.get('disk').fileMb(aSpec({ diskMb: 10240 }))], [3000, 4096]);
});

test('making and arming: memory needs nothing, disk hands over to the part that watches workspaces on disk', async () => {
  const { stores, asked, docker } = table(), spec = aSpec({ storage: 'disk', diskMb: 3000 });
  assert.equal(await stores.get('ram').make(NAME, OWNER, spec), true, 'nothing new that would have to go again');
  assert.equal(await stores.get('ram').arm(NAME, OWNER, spec), undefined);
  assert.deepEqual(asked, []);
  assert.equal(await stores.get('disk').make(NAME, OWNER, spec), 'what makeVolumes said');
  assert.equal(await stores.get('disk').arm(NAME, OWNER, spec), 'what armDisk said');
  assert.deepEqual(asked, [['makeVolumes', NAME, OWNER, spec], ['armDisk', NAME, OWNER, 3000]]);
  assert.deepEqual(docker.calls, [], 'Docker is not asked anything for this');
});

test('the mark of the files: in memory it changes with every start, on disk it stays for as long as the volume does', async () => {
  const { stores, docker } = table();
  assert.equal(await stores.get('ram').gen(NAME, 'this-start'), 'this-start');
  docker.volume(`${NAME}-ws`, {}, { createdAt: '2026-01-10T08:00:00Z' });
  const first = await stores.get('disk').gen(NAME, 'this-start');
  assert.equal(first, hash(NAME + '2026-01-10T08:00:00Z').slice(0, 12));
  assert.equal(await stores.get('disk').gen(NAME, 'another-start'), first);
  assert.deepEqual(docker.asked(), ['GET /volumes/sbx-0123456789abcdef0123-ws', 'GET /volumes/sbx-0123456789abcdef0123-ws']);
  docker.volume(`${NAME}-ws`, {}, { createdAt: '2026-01-11T09:30:00Z' });               // the workspace was reset
  assert.notEqual(await stores.get('disk').gen(NAME, 'this-start'), first);
});
