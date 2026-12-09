'use strict';
// The kinds of storage a workspace can have. A new kind is a new entry here; the other parts never ask which kind
// it is, they ask the entry.
//   ram   /workspace and the home folder are RAM disks, gone when the sandbox is removed
//   disk  they are Docker volumes with a size limit; a shared environment keeps them until it is reset
// Every entry has the same members, so one can stand in for another:
//   refusal()               why this server cannot give this storage right now ('' when it can)
//   diskMb(asked)           the disk limit a workspace gets, in MB, from what its environment asked for
//   env                     variables the user's commands get
//   fileMb(spec)            the largest file a command may write, in MB
//   tmpfs(spec)             the RAM disks of the container, /tmp among them, sized from its memory
//   mounts(name)            the volumes of the container, as a piece of Docker's HostConfig
//   make(name, owner, spec) makes what the workspace needs before its container is made; resolves to false when
//                           that is new and may be removed again if making the sandbox fails, else to true
//   arm(name, owner, spec)  called before the sandbox gets work to do
//   gen(name, up)           a mark that changes when the files of the workspace are gone (up: the mark of this
//                           start of the container)
const { DISK_TMP } = require('./sandbox');
const { hash, range } = require('./util');

// A RAM disk takes its room from the memory of the sandbox, and what is on it cannot be swapped out. So the RAM disks
// of a sandbox are shares of its memory that leave at least an eighth of it to the programs: a full RAM disk then says
// "No space left on device", and the rm that frees it still has memory to run in.
const ramDisk = (mb, rest) => `rw,exec,size=${Math.max(16, Math.floor(mb))}m,${rest}`;
const TMP_DISK = 'mode=1777', USER_DISK = 'uid=1000,gid=1000,mode=755';

// docker: one request to Docker. freeMb(): room on the server's disk, null when unknown. MAX_DISK: the largest
// disk limit, 0 turns disk storage off. makeVolumes, armDisk: see disk.js. Returns a Map of name -> entry.
module.exports = function createStorage({ docker, freeMb, makeVolumes, armDisk, MAX_DISK }) {
  const ram = {
    refusal: () => '', diskMb: () => 0, env: [], fileMb: () => 512,
    tmpfs: spec => ({ '/tmp': ramDisk(spec.memMb / 8, TMP_DISK), '/workspace': ramDisk(spec.memMb / 2, USER_DISK), '/home/sandbox': ramDisk(spec.memMb / 4, USER_DISK) }),
    mounts: () => ({}), make: async () => true, arm: async () => {}, gen: async (name, up) => up,
  };
  const disk = {
    refusal: () => MAX_DISK > 0 && freeMb() != null ? '' : MAX_DISK > 0 ? 'Workspaces on disk are not installed on this server. Run install.sh again.' : 'Workspaces on disk are turned off on this server.',
    diskMb: asked => Math.round(range(asked, 256, MAX_DISK, Math.min(2048, MAX_DISK))),
    env: [`TMPDIR=${DISK_TMP}`],
    fileMb: spec => Math.min(spec.diskMb, 4096),
    tmpfs: spec => ({ '/tmp': ramDisk(spec.memMb / 4, TMP_DISK) }),         // temporary files of the user go to DISK_TMP
    mounts: name => ({ Mounts: [{ Type: 'volume', Source: `${name}-ws`, Target: '/workspace' }, { Type: 'volume', Source: `${name}-home`, Target: '/home/sandbox' },
      { Type: 'volume', Target: DISK_TMP, VolumeOptions: { Labels: { 'sleutel.tmp': '1' } } }] }),               // no name: removed with the container
    make: (name, owner, spec) => makeVolumes(name, owner, spec),
    arm: (name, owner, spec) => armDisk(name, owner, spec.diskMb),
    gen: async name => hash(name + ((await docker('GET', `/volumes/${name}-ws`)).CreatedAt || '')).slice(0, 12),
  };
  return new Map([['ram', ram], ['disk', disk]]);
};
