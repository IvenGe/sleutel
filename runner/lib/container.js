'use strict';
// What the container of a sandbox looks like for Docker: the lock-down that every sandbox gets, and the limits,
// network and storage of its environment. It only writes that description down; boxes.js makes the container.
//
// Every sandbox: non-root user 1000, all capabilities dropped, no-new-privileges, read-only system, limits on
// memory, CPU, processes and file size, no log kept by Docker, never restarted by Docker.
const { USER } = require('./sandbox');

// nets, stores: the kinds of network and storage (nets.js, storage.js). Returns boxConfig(name, owner, spec).
module.exports = function createContainer({ nets, stores }) {
  return function boxConfig(name, owner, spec) {
    const mb = 1048576, net = nets.get(spec.net), store = stores.get(spec.storage), fsize = store.fileMb(spec) * mb;
    return {
      Image: spec.ref, Cmd: net.cmd, User: USER, WorkingDir: '/workspace', Hostname: 'sandbox',
      Labels: { 'sleutel.sandbox': '1', 'sleutel.owner': owner, 'sleutel.env': spec.id, 'sleutel.scope': spec.scope, 'sleutel.spec': spec.hash, 'sleutel.net': spec.net,
        'sleutel.image': spec.image, 'sleutel.mem': String(spec.memMb), 'sleutel.disk': String(spec.diskMb), 'sleutel.idle': String(spec.idleMin) },
      HostConfig: {
        NetworkMode: net.network, Init: true, ReadonlyRootfs: true, CapDrop: ['ALL'], SecurityOpt: ['no-new-privileges'],
        Memory: spec.memMb * mb, MemorySwap: spec.memMb * mb, NanoCpus: Math.round(spec.cpus * 1e9), PidsLimit: spec.pids, OomScoreAdj: 500,
        Ulimits: [{ Name: 'nofile', Soft: 4096, Hard: 8192 }, { Name: 'fsize', Soft: fsize, Hard: fsize }],
        Tmpfs: { '/tmp': 'rw,exec,size=512m,mode=1777', ...store.tmpfs },
        ...store.mounts(name),
        ...net.binds(name),
        LogConfig: { Type: 'none', Config: {} }, RestartPolicy: { Name: 'no' },
      },
    };
  };
};
