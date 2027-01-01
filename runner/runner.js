'use strict';
// Sleutel sandbox runner: runs shell commands for the chat model in locked-down Docker containers.
// Only sleutel_api talks to this service (private Docker network + shared token). No dependencies.
//
// A sandbox is made from an environment: a description, sent along with each command, that says which image it
// starts from, how much memory, CPU and disk it gets, what it may reach on the network, and which scripts prepare
// it. Without one, a command runs in the default environment (one throw-away sandbox per chat, in memory).
//
//   image    one of the images installed on this server (label sleutel.sandbox.image)
//   scope    chat: every chat gets its own sandbox / shared: all chats that pick the environment use the same one
//   storage  ram: /workspace and the home folder are RAM disks, gone when the sandbox is removed
//            disk: they are Docker volumes with a size limit; a shared environment keeps them until it is reset
//   net      none: no network at all
//            limited: only the hosts on the environment's list, through the egress proxy (see egress.js)
//            open: the public internet (a separate Docker network; the host firewall keeps it away from this
//                  server and from private addresses)
//   setup    script that runs once when the workspace is made; start: script that runs every time it starts
//   apt, pip, npm   extra packages, installed once into an image of their own that the sandboxes then start from
//   workdir  the folder its commands start in
//
// Every sandbox: non-root user 1000, all capabilities dropped, no-new-privileges, read-only system, limits on
// memory, CPU, processes and file size, removed after a while without use. A workspace on disk is watched and its
// sandbox stopped when it goes over its limit; a sandbox that ran out of processes is cleaned out. The Docker
// socket is mounted into this container only; sandboxes never see it. Everything a request asks for is checked
// and capped here, and every sandbox and workspace belongs to one user: nobody else can run in it, read from it
// or remove it.
//
// This file only puts the runner together: it reads the settings, builds every part with the things that part
// needs, and starts the server and the two timers. What the parts do is in lib/, one file per job. None of them
// reads the environment, the clock or Docker's socket by itself, so each can be built on its own with stand-ins
// (see test/unit).

const http = require('http');
const crypto = require('crypto');

const readConfig = require('./lib/config');
const createNotes = require('./lib/notes');
const createDocker = require('./lib/docker');
const createExec = require('./lib/exec');
const createInventory = require('./lib/inventory');
const createQueue = require('./lib/queue');
const createEgressDir = require('./lib/egressdir');
const createFreeSpace = require('./lib/freespace');
const createImages = require('./lib/images');
const createMemory = require('./lib/memory');
const createNets = require('./lib/nets');
const createStorage = require('./lib/storage');
const createSpec = require('./lib/spec');
const createContainer = require('./lib/container');
const createSetup = require('./lib/setup');
const createDisk = require('./lib/disk');
const createBoxes = require('./lib/boxes');
const createSoftware = require('./lib/software');
const createSweep = require('./lib/sweep');
const createFiles = require('./lib/files');
const createRun = require('./lib/run');
const createStatus = require('./lib/status');
const createCleanup = require('./lib/cleanup');
const createRoutes = require('./lib/routes');
const createHttp = require('./lib/http');
const { boxName } = require('./lib/sandbox');

const { PORT, SOCK, TOKEN, IMAGE, NET, ALLOW_OPEN, EGRESS_DIR, EGRESS_HOST, IDLE_MIN, MAX_IDLE, MAX_PER_USER, MEM, CPUS, MAX_CPUS, MAX_PIDS, MAX_MEM, TOTAL_MEM,
  MAX_DISK, MAX_USER_DISK, MAX_STORED, MIN_FREE, PROBE, SETUP_MAX_MIN, JOB_MAX_MIN, MAX_BUILT, BUILD_MAX_MIN, BUILT_KEEP_DAYS, DOCKER_MS } = readConfig(process.env);
if (!TOKEN && require.main === module) { console.error('RUNNER_TOKEN is required'); process.exit(1); }

// The world outside, as the parts get it. Each is looked up at the moment it is used.
const clock = () => Date.now();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.error(...a);
const randomHex = n => crypto.randomBytes(n).toString('hex');

const { lastUse, idleMin, started, usage, disks, making, replaced } = createNotes();
const { docker, exec: dockerExec } = createDocker({ SOCK, DOCKER_MS });
const { exec, put } = createExec({ dockerExec });
const { list, volumes, owned } = createInventory({ docker });
const { queued, busy } = createQueue({ sleep });
const egress = createEgressDir({ EGRESS_DIR, EGRESS_HOST, clock, sleep });
const freeMb = createFreeSpace({ PROBE });
// The images and the memory of this server. The parts ask for them through `server`, so that a test can put a
// pretend server in its place (see pretend, at the end).
const server = { images: createImages({ docker, IMAGE, clock }), memLimits: createMemory({ docker, MEM, MAX_MEM, TOTAL_MEM }) };
const images = () => server.images(), memLimits = () => server.memLimits();
const nets = createNets({ ALLOW_OPEN, NET, egress });
const { makeVolumes, armDisk, watchDisks, diskReport, diskWhy } = createDisk({ docker, exec, volumes, freeMb, busy, disks, usage, started, MAX_USER_DISK, MAX_STORED, MIN_FREE, clock, sleep, log });
const stores = createStorage({ docker, freeMb, makeVolumes, armDisk, MAX_DISK });
const { normSpec, userEnv } = createSpec({ images, memLimits, nets, stores, MEM, CPUS, MAX_CPUS, MAX_PIDS, IDLE_MIN, MAX_IDLE, MAX_BUILT, JOB_MAX_MIN });
const boxConfig = createContainer({ nets, stores });
const { boot, bootState, waitBoot, bootLog } = createSetup({ exec, put, userEnv, owned, isDue: name => !!(started.get(name) || {}).bootDue, SETUP_MAX_MIN, clock, sleep });
const { ensure, removeBox, forget, stop } = createBoxes({ docker, exec, list, volumes, memLimits, nets, stores, boxConfig, boot, egress, busy,
  lastUse, idleMin, started, disks, usage, making, replaced, MAX_PER_USER, MEM, clock });
const { builtReady, tidy: tidySoftware } = createSoftware({ docker, images, memLimits, freeMb, NET, MAX_CPUS, MAX_BUILT, BUILD_MAX_MIN, BUILT_KEEP_DAYS, MIN_FREE, clock, sleep, log, randomHex });
const { crowded, sweep } = createSweep({ docker, exec, boot, started, log });
const { putFiles, outFiles, readFile } = createFiles({ exec, owned, lastUse, clock });
const boxEnv = name => docker('GET', `/containers/${name}/json`).then(i => (i && i.Config && i.Config.Env) || []);
const run = createRun({ exec, ensure, builtReady, bootState, waitBoot, putFiles, outFiles, diskReport, diskWhy, crowded, sweep, nets, userEnv, boxEnv, boot,
  disks, started, lastUse, replaced, clock, randomHex });
const status = createStatus({ docker, images, memLimits, list, volumes, bootState, nets, stores, busy, lastUse, idleMin, usage, disks, started,
  MEM, CPUS, MAX_CPUS, MAX_PIDS, MAX_DISK, MAX_USER_DISK, MAX_STORED, IDLE_MIN, MAX_IDLE, MAX_PER_USER, JOB_MAX_MIN, SETUP_MAX_MIN, MAX_BUILT, BUILD_MAX_MIN });
const reap = createCleanup({ docker, exec, list, volumes, removeBox, forget, armDisk, tidySoftware, egress, busy,
  lastUse, idleMin, disks, usage, making, replaced, IDLE_MIN, JOB_MAX_MIN, clock });
// Everything that can be asked of the runner is an entry in this table.
const routes = createRoutes({ status, stop, readFile, bootLog, normSpec, run, queued, busy, clock });
const handle = createHttp({ TOKEN, routes, log });

if (require.main === module) {
  setInterval(() => reap().catch(e => log('reap', e.message)), 60000);       // the clean-up of what is unused: a pass every minute
  setInterval(watchDisks, 750);                                              // the watch on workspaces on disk
  http.createServer(handle).listen(PORT, () => console.log(`sleutel-runner on ${PORT}, image ${IMAGE}, open network: ${ALLOW_OPEN ? 'yes' : 'off'}, limited network: ${EGRESS_HOST ? 'when the egress proxy runs' : 'not installed'}, workspaces on disk: ${stores.get('disk').refusal() ? 'no' : 'yes'}`));
}
// For the tests: the checks on an environment, with the images and memory of a pretend server.
module.exports = { normSpec, boxName, userEnv, boxConfig, pretend: o => { server.images = async () => new Map(o.images.map(i => [i.key, i])); server.memLimits = createMemory({ docker: async () => ({ MemTotal: o.memMb * 1048576 }), MEM, MAX_MEM, TOTAL_MEM }); } };
