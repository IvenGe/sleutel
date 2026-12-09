'use strict';
// The checks on an environment. A sandbox is made from an environment: a description, sent along with each
// command, that says which image it starts from, how much memory, CPU and disk it gets, what it may reach on the
// network, and which scripts prepare it. Without one, a command runs in the default environment (one throw-away
// sandbox per chat, in memory).
//
//   image    one of the images installed on this server (label sleutel.sandbox.image)
//   scope    chat: every chat gets its own sandbox / shared: all chats that pick the environment use the same one
//   storage  one of the kinds in storage.js (ram, disk); a shared environment is always on disk
//   net      one of the kinds in nets.js (none, limited, open)
//   setup    script that runs once when the workspace is made; start: script that runs every time it starts
//   apt, pip, npm   extra packages (the kinds in packages.js), installed once into an image of their own that the
//                   sandboxes then start from
//   workdir  the folder its commands start in
//
// Everything a request asks for is checked and capped here, so that the other parts can trust a description. This
// part makes nothing and talks to nobody but the collaborators it is handed.
const { BUILT } = require('./sandbox');
const { RECIPE, MAX_PKGS, PACKAGES } = require('./packages');
const { hash, fail, range, envList } = require('./util');

const VAR = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/, WORKDIR = /^\/(workspace|home\/sandbox)(\/[A-Za-z0-9._@+-]+)*$/;

// images(): the images on offer (images.js). memLimits(): { one, total } in MB (memory.js). nets, stores: the
// kinds of network and storage (nets.js, storage.js). The rest are settings (config.js).
// Returns { normSpec, userEnv }.
module.exports = function createSpec({ images, memLimits, nets, stores, MEM, CPUS, MAX_CPUS, MAX_PIDS, IDLE_MIN, MAX_IDLE, MAX_BUILT, JOB_MAX_MIN }) {
  // Turns what the request asked for into a complete description, or throws a 400 the user can read.
  async function normSpec(raw, legacyInternet) {
    const e = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const bad = m => fail(400, m);
    const id = e.id == null || e.id === '' ? 'default' : String(e.id);
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id)) throw bad('The environment has no valid id.');
    const imgs = await images(), image = imgs.get(e.image == null || e.image === '' ? 'base' : String(e.image));
    if (!image) throw bad(`The image "${String(e.image).slice(0, 40)}" of this environment is not installed on the server.`);
    if (image.missing) throw fail(503, 'The sandbox image is not installed on the server. Run install.sh again.');
    const net = e.net == null ? (legacyInternet ? 'open' : 'none') : String(e.net);
    if (!nets.has(net)) throw bad('The network setting of this environment is not valid.');
    const noNet = nets.get(net).refusal(); if (noNet) throw bad(noNet);
    const rules = nets.get(net).hosts(e);
    const scope = e.scope === 'shared' ? 'shared' : 'chat';
    const storage = scope === 'shared' ? 'disk' : stores.has(e.storage) ? e.storage : 'ram';
    const noStore = stores.get(storage).refusal(); if (noStore) throw bad(noStore);
    const lim = await memLimits();
    const setup = e.setup == null ? '' : String(e.setup).replace(/\r\n/g, '\n'), start = e.start == null ? '' : String(e.start).replace(/\r\n/g, '\n');
    if (setup.length > 20000) throw bad('The setup script is longer than 20,000 characters.');
    if (start.length > 4000) throw bad('The start script is longer than 4,000 characters.');
    const vars = [], askedVars = Object.entries(e.vars && typeof e.vars === 'object' && !Array.isArray(e.vars) ? e.vars : {});
    // More are refused, not dropped: the commands would miss the ones at the end without a word.
    if (askedVars.length > 50) throw bad(`An environment can have at most 50 variables; this one has ${askedVars.length}.`);
    for (const [k, v] of askedVars) {
      if (!VAR.test(k)) throw bad(`"${String(k).slice(0, 40)}" is not a valid name for a variable.`);
      if (String(v).length > 8000) throw bad(`The value of the variable ${k} is too long.`);
      if (/\0/.test(String(v))) throw bad(`The value of the variable ${k} has a zero byte in it, which a variable cannot hold.`);
      vars.push(`${k}=${v}`);
    }
    // Extra packages: names only, so that nothing else can end up in a command that runs as root (see software.js).
    const pk = {};
    for (const { kind, name, example } of PACKAGES) {
      const names = [...new Set((Array.isArray(e[kind]) ? e[kind] : []).map(x => String(x).trim()).filter(Boolean))];
      if (names.length > MAX_PKGS) throw bad(`An environment can have at most ${MAX_PKGS} ${kind} packages.`);
      for (const x of names) if (!name.test(x)) throw bad(`"${x.slice(0, 60)}" is not something ${kind} can install here. Give the name of a package, with a version if you like (${example}).`);
      pk[kind] = names.sort();
    }
    const extra = PACKAGES.some(({ kind }) => pk[kind].length > 0);
    if (extra && MAX_BUILT <= 0) throw bad('Extra packages for environments are turned off on this server.');
    const workdir = e.workdir == null || e.workdir === '' ? '/workspace' : String(e.workdir).replace(/\/+$/, '');
    if (workdir.length > 200 || !WORKDIR.test(workdir) || workdir.split('/').some(x => x === '.' || x === '..')) throw bad('The start folder must be a folder in /workspace or /home/sandbox, with only letters, digits and . _ - + @ in its name.');
    const spec = {
      id, image: image.key, ref: image.ref, net, hosts: rules, scope, storage, workdir,
      memMb: Math.round(range(e.memMb, 128, lim.one, Math.min(MEM, lim.one))), cpus: Math.round(range(e.cpus, 0.25, MAX_CPUS, CPUS) * 100) / 100,
      pids: Math.round(range(e.pids, 64, MAX_PIDS, 256)), diskMb: stores.get(storage).diskMb(e.diskMb),
      idleMin: Math.round(range(e.idleMin, 5, MAX_IDLE, IDLE_MIN)), setup, start, vars,
    };
    // With extra packages the sandbox starts from an image made for that list of packages on this base image.
    if (extra) { spec.build = { ...pk, baseId: image.id, basePrint: image.print, hash: hash(JSON.stringify([RECIPE, image.print, ...PACKAGES.map(({ kind }) => pk[kind])])).slice(0, 24) }; spec.ref = `${BUILT}:${spec.build.hash}`; }
    // A sandbox is made again when one of these changes (or its image is built again with something else in it); its
    // workspace on disk is kept.
    spec.hash = hash(JSON.stringify([spec.ref, image.print, spec.net, spec.scope, spec.storage, spec.memMb, spec.cpus, spec.pids, spec.diskMb])).slice(0, 16);
    return spec;
  }
  // What the user's commands and scripts see. The runner's own helper commands do not get the user's variables.
  // The environment's own variables may replace the defaults, but not what the runner sets here.
  const userEnv = spec => envList(spec.vars, [...nets.get(spec.net).env, ...stores.get(spec.storage).env,
    `SLEUTEL_ENV=${spec.id}`, `JOB_MAX_SEC=${JOB_MAX_MIN * 60}`]);
  return { normSpec, userEnv };
};
