'use strict';
// What the container of a sandbox looks like for Docker (lib/container.js), for every kind of network and every
// kind of storage. The values are the ones the runner has always sent to Docker.
const test = require('node:test');
const assert = require('node:assert/strict');
const createContainer = require('../../lib/container');
const createNets = require('../../lib/nets');
const createStorage = require('../../lib/storage');
const { fakeEgress, aSpec } = require('./fakes');

const NAME = 'sbx-0123456789abcdef0123', OWNER = 'aaaaaaaa1111', MB = 1048576;
function parts() {
  const nets = createNets({ ALLOW_OPEN: true, NET: 'sleutel_sandbox', egress: fakeEgress() });
  const stores = createStorage({ docker: async () => ({}), freeMb: () => 50000, makeVolumes: async () => false, armDisk: async () => {}, MAX_DISK: 10240 });
  return { nets, stores, boxConfig: createContainer({ nets, stores }) };
}
// An environment with limits of its own, on one kind of network and one kind of storage.
const spec = (net, storage) => aSpec({ id: 'e1', net, storage, hosts: net === 'limited' ? ['example.com'] : [], memMb: 600, cpus: 1.5, pids: 300,
  diskMb: storage === 'disk' ? 3000 : 0, idleMin: 30, hash: 'a2c3721c3569a5cc' });
const KINDS = ['none', 'limited', 'open'].flatMap(net => ['ram', 'disk'].map(storage => [net, storage]));

const FORWARD = 'while :; do /usr/bin/socat TCP4-LISTEN:3128,bind=127.0.0.1,reuseaddr,fork,max-children=128 UNIX-CONNECT:/run/egress/proxy.sock 2>/dev/null; /bin/sleep 1; done & exec /bin/sleep infinity';
// The RAM disks of a sandbox with 600 MB of memory: shares of it, which leave the programs room to run.
const RAM_DISKS = { '/tmp': 'rw,exec,size=75m,mode=1777', '/workspace': 'rw,exec,size=300m,uid=1000,gid=1000,mode=755', '/home/sandbox': 'rw,exec,size=150m,uid=1000,gid=1000,mode=755' };
const DISK_TMP = { '/tmp': 'rw,exec,size=150m,mode=1777' };
const VOLUMES = [{ Type: 'volume', Source: `${NAME}-ws`, Target: '/workspace' }, { Type: 'volume', Source: `${NAME}-home`, Target: '/home/sandbox' },
  { Type: 'volume', Target: '/var/tmp', VolumeOptions: { Labels: { 'sleutel.tmp': '1' } } }];

test('a sandbox without network, with its files in memory: the whole description', () => {
  assert.deepEqual(parts().boxConfig(NAME, OWNER, spec('none', 'ram')), {
    Image: 'sleutel-sandbox', Cmd: ['/bin/sleep', 'infinity'], User: '1000:1000', WorkingDir: '/workspace', Hostname: 'sandbox',
    Labels: { 'sleutel.sandbox': '1', 'sleutel.owner': 'aaaaaaaa1111', 'sleutel.env': 'e1', 'sleutel.scope': 'chat', 'sleutel.spec': 'a2c3721c3569a5cc', 'sleutel.net': 'none',
      'sleutel.image': 'base', 'sleutel.mem': '600', 'sleutel.disk': '0', 'sleutel.idle': '30' },
    HostConfig: {
      NetworkMode: 'none', Init: true, ReadonlyRootfs: true, CapDrop: ['ALL'], SecurityOpt: ['no-new-privileges'],
      Memory: 629145600, MemorySwap: 629145600, NanoCpus: 1500000000, PidsLimit: 300, OomScoreAdj: 500,
      Ulimits: [{ Name: 'nofile', Soft: 4096, Hard: 8192 }, { Name: 'fsize', Soft: 536870912, Hard: 536870912 }],
      Tmpfs: RAM_DISKS,
      LogConfig: { Type: 'none', Config: {} }, RestartPolicy: { Name: 'no' },
    },
  });
});

test('a sandbox with the limited network and a workspace on disk: the whole description', () => {
  assert.deepEqual(parts().boxConfig(NAME, OWNER, spec('limited', 'disk')), {
    Image: 'sleutel-sandbox', Cmd: ['/bin/sh', '-c', FORWARD], User: '1000:1000', WorkingDir: '/workspace', Hostname: 'sandbox',
    Labels: { 'sleutel.sandbox': '1', 'sleutel.owner': 'aaaaaaaa1111', 'sleutel.env': 'e1', 'sleutel.scope': 'chat', 'sleutel.spec': 'a2c3721c3569a5cc', 'sleutel.net': 'limited',
      'sleutel.image': 'base', 'sleutel.mem': '600', 'sleutel.disk': '3000', 'sleutel.idle': '30' },
    HostConfig: {
      NetworkMode: 'none', Init: true, ReadonlyRootfs: true, CapDrop: ['ALL'], SecurityOpt: ['no-new-privileges'],
      Memory: 629145600, MemorySwap: 629145600, NanoCpus: 1500000000, PidsLimit: 300, OomScoreAdj: 500,
      Ulimits: [{ Name: 'nofile', Soft: 4096, Hard: 8192 }, { Name: 'fsize', Soft: 3145728000, Hard: 3145728000 }],
      Tmpfs: DISK_TMP,
      Mounts: VOLUMES,
      Binds: [`/srv/egress/${NAME}:/run/egress:ro`],
      LogConfig: { Type: 'none', Config: {} }, RestartPolicy: { Name: 'no' },
    },
  });
});

test('every sandbox is locked down the same way, whatever its network and storage', () => {
  const { boxConfig } = parts();
  for (const [net, storage] of KINDS) {
    const c = boxConfig(NAME, OWNER, spec(net, storage)), h = c.HostConfig, where = `${net}/${storage}`;
    assert.deepEqual([c.User, c.WorkingDir, c.Hostname], ['1000:1000', '/workspace', 'sandbox'], where);                      // never root
    assert.deepEqual([h.Init, h.ReadonlyRootfs, h.CapDrop, h.SecurityOpt], [true, true, ['ALL'], ['no-new-privileges']], where);
    assert.deepEqual([h.Memory, h.MemorySwap, h.NanoCpus, h.PidsLimit, h.OomScoreAdj], [600 * MB, 600 * MB, 1.5e9, 300, 500], where);  // no swap on top of its memory
    assert.deepEqual(h.Ulimits[0], { Name: 'nofile', Soft: 4096, Hard: 8192 }, where);
    assert.match(h.Tmpfs['/tmp'], /^rw,exec,size=\d+m,mode=1777$/, where);
    assert.deepEqual([h.LogConfig, h.RestartPolicy], [{ Type: 'none', Config: {} }, { Name: 'no' }], where);                  // Docker keeps no log and never restarts it
    assert.ok(!('Privileged' in h) && !('CapAdd' in h) && !('PortBindings' in h), where);
  }
});

test('the kind of network decides what the container runs and what it is connected to', () => {
  const { boxConfig } = parts();
  for (const storage of ['ram', 'disk']) {
    const none = boxConfig(NAME, OWNER, spec('none', storage)), limited = boxConfig(NAME, OWNER, spec('limited', storage)), open = boxConfig(NAME, OWNER, spec('open', storage));
    assert.deepEqual([none.Cmd, none.HostConfig.NetworkMode, none.HostConfig.Binds], [['/bin/sleep', 'infinity'], 'none', undefined]);
    // Limited: no network of its own either. It only gets the folder with the socket of the egress proxy, read-only,
    // and runs the program that turns that socket into a proxy on 127.0.0.1:3128.
    assert.deepEqual([limited.Cmd, limited.HostConfig.NetworkMode, limited.HostConfig.Binds], [['/bin/sh', '-c', FORWARD], 'none', [`/srv/egress/${NAME}:/run/egress:ro`]]);
    assert.deepEqual([open.Cmd, open.HostConfig.NetworkMode, open.HostConfig.Binds], [['/bin/sleep', 'infinity'], 'sleutel_sandbox', undefined]);
    for (const c of [none, limited, open]) assert.equal(c.Labels['sleutel.net'], c === none ? 'none' : c === limited ? 'limited' : 'open');
  }
});

test('the kind of storage decides where the workspace and the home folder are', () => {
  const { boxConfig } = parts();
  for (const net of ['none', 'limited', 'open']) {
    const ram = boxConfig(NAME, OWNER, spec(net, 'ram')).HostConfig, disk = boxConfig(NAME, OWNER, spec(net, 'disk')).HostConfig;
    assert.deepEqual([ram.Tmpfs, ram.Mounts], [RAM_DISKS, undefined], net);
    // On disk: two volumes named after the sandbox, and one without a name for temporary files that goes with the container.
    assert.deepEqual([disk.Tmpfs, disk.Mounts], [DISK_TMP, VOLUMES], net);
  }
});

// What is on a RAM disk counts towards the memory of the sandbox and cannot be swapped out. RAM disks that could hold
// more than the memory let a full workspace kill every later command, also the rm that would free it.
test('the RAM disks of a sandbox together leave at least an eighth of its memory to its programs', () => {
  const { boxConfig } = parts(), sizes = t => Object.values(t).map(o => +/size=(\d+)m/.exec(o)[1]);
  for (const memMb of [128, 256, 512, 600, 768, 1024, 4096]) for (const storage of ['ram', 'disk']) {
    const t = boxConfig(NAME, OWNER, { ...spec('none', storage), memMb }).HostConfig.Tmpfs, total = sizes(t).reduce((a, b) => a + b, 0);
    assert.ok(total <= memMb * 7 / 8, `${storage} with ${memMb} MB: ${JSON.stringify(t)}`);
    assert.ok(sizes(t).every(mb => mb >= 16), 'and each can hold something');
  }
  const t = boxConfig(NAME, OWNER, { ...spec('none', 'ram'), memMb: 1024 }).HostConfig.Tmpfs;
  assert.deepEqual(sizes(t), [128, 512, 256], '/tmp an eighth, /workspace half, the home folder a quarter');
});

test('the largest file a command may write: 512 MB in memory, on disk the disk limit but never more than 4 GB', () => {
  const { boxConfig } = parts(), fsize = s => boxConfig(NAME, OWNER, s).HostConfig.Ulimits[1];
  assert.deepEqual(fsize(spec('none', 'ram')), { Name: 'fsize', Soft: 512 * MB, Hard: 512 * MB });
  assert.deepEqual(fsize(spec('none', 'disk')), { Name: 'fsize', Soft: 3000 * MB, Hard: 3000 * MB });
  assert.deepEqual(fsize({ ...spec('none', 'disk'), diskMb: 10240 }), { Name: 'fsize', Soft: 4096 * MB, Hard: 4096 * MB });
});

test('the labels say whose sandbox it is and what it was made with', () => {
  const { boxConfig } = parts();
  const c = boxConfig(NAME, 'bbbbbbbb2222', aSpec({ id: 'proj', image: 'dev', ref: 'sleutel-sandbox-dev:latest', scope: 'shared', storage: 'disk', memMb: 768, diskMb: 2048, hash: 'e393490432a231e9' }));
  assert.equal(c.Image, 'sleutel-sandbox-dev:latest');
  assert.deepEqual(c.Labels, { 'sleutel.sandbox': '1', 'sleutel.owner': 'bbbbbbbb2222', 'sleutel.env': 'proj', 'sleutel.scope': 'shared', 'sleutel.spec': 'e393490432a231e9',
    'sleutel.net': 'none', 'sleutel.image': 'dev', 'sleutel.mem': '768', 'sleutel.disk': '2048', 'sleutel.idle': '60' });
});

test('a part of a CPU is given to Docker in whole billionths', () => {
  const { boxConfig } = parts();
  assert.equal(boxConfig(NAME, OWNER, aSpec({ cpus: 0.25 })).HostConfig.NanoCpus, 250000000);
  assert.equal(boxConfig(NAME, OWNER, aSpec({ cpus: 0.33 })).HostConfig.NanoCpus, 330000000);
});

test('a new kind of network or storage is a new entry in its table: this part does not change', () => {
  const { nets, stores, boxConfig } = parts();
  nets.set('lab', { ...nets.get('none'), cmd: ['sleep', '1d'], network: 'lab_net', binds: name => ({ Binds: [`/lab/${name}:/lab`] }) });
  stores.set('scratch', { ...stores.get('ram'), fileMb: () => 1, tmpfs: () => ({ '/workspace': 'rw,size=1m' }), mounts: () => ({ Mounts: [{ Type: 'volume', Target: '/home/sandbox' }] }) });
  const c = boxConfig(NAME, OWNER, aSpec({ net: 'lab', storage: 'scratch' }));
  assert.deepEqual([c.Cmd, c.HostConfig.NetworkMode, c.HostConfig.Binds], [['sleep', '1d'], 'lab_net', [`/lab/${NAME}:/lab`]]);
  assert.deepEqual([c.HostConfig.Tmpfs, c.HostConfig.Mounts, c.HostConfig.Ulimits[1].Soft], [{ '/workspace': 'rw,size=1m' }, [{ Type: 'volume', Target: '/home/sandbox' }], MB]);
});

// The programs a sandbox starts with run as its first process, through the PATH of its image, which puts the user's
// own folders (~/.local/bin) first: a program of that name that a command put there would run in their place, when a
// command a kept prefix let through makes or starts the sandbox again. So each is named by its folder.
test('the programs a sandbox starts with are named by their folder', () => {
  const nets = createNets({ ALLOW_OPEN: true, NET: 'sleutel_sandbox', egress: { hostPath: n => `/srv/egress/${n}`, up: () => true, installed: true, writePolicy: () => {}, blockedSince: () => [] } });
  for (const kind of ['none', 'limited', 'open']) {
    const cmd = nets.get(kind).cmd;
    assert.match(cmd[0], /^\//, kind);
    if (cmd[1] === '-c') for (const word of cmd[2].split(/[;&|]+/).map(x => x.trim().split(/\s+/)[0]).filter(w => w && !/^(while|do|done|exec|:)$/.test(w))) assert.match(word, /^\//, `${kind}: ${word}`);
  }
});
