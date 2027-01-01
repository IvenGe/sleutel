'use strict';
// Extra software for environments: images that are a sandbox image plus a list of packages.
//
// An environment can list extra packages (apt, pip, npm). They are installed once, in a container of their own that
// is then kept as an image; the sandboxes of the environment start from that image and are as locked down as any
// other, also when they have no network. The same list on the same base image gives the same image, whoever asks.
// That container works as root, but without anybody's files, on the firewalled sandbox network, and with only the
// rights a package manager needs. Of the request, only package names that were checked reach it.
// The script that installs the packages, and what a package may be called, are in packages.js.
//
// Installing takes minutes and a good part of the server, so it goes in a line: two installations at a time, the
// others wait in the order they came, and each answer says where a list is in the line. A user has at most two
// lists waiting or running, so that one user cannot fill the line, and the line takes at most ten: past that the
// answer says at once that the server is busy, rather than letting a list wait for an hour.
const { gone, unframe } = require('./docker');
const { USER, BUILT, nameOf } = require('./sandbox');
const { BUILD_SH, buildEnv } = require('./packages');
const { fail } = require('./util');

const RUNNING_MAX = 2, PER_USER = 2, WAITING_MAX = 10;   // installations at a time; waiting or running per user; waiting in all

// docker: one request to Docker. images(): the images on offer. memLimits(): { one, total } in MB. freeMb(): room
// on the server's disk. NET: the Docker network the installing container uses. MAX_CPUS, MAX_BUILT, BUILD_MAX_MIN,
// BUILT_KEEP_DAYS, MIN_FREE: settings. clock(): the time now. sleep(ms): waits. log(...): a line for the log of
// the server. randomHex(n): n random bytes as text. Returns { builtReady, tidy }.
module.exports = function createSoftware({ docker, images, memLimits, freeMb, NET, MAX_CPUS, MAX_BUILT, BUILD_MAX_MIN, BUILT_KEEP_DAYS, MIN_FREE, clock, sleep, log, randomHex }) {
  const BORN = clock(), INSTANCE = randomHex(6);   // this start of the runner
  const builds = new Map();                        // hash of a package list -> { state: waiting | running | failed, at, code, started, place, log }
  const builtUse = new Map();                      // the same hash -> when an environment last asked for its image
  const waiting = [], going = new Set();           // the line: { spec, st, owner } in the order they came, and those being installed
  const noRoom = new WeakSet();                    // failed answers that only said the server had no room
  // The room for images is counted and taken one at a time. Two installations that counted at once both found room
  // for one more image, and when both removed images nobody used, each counted wrong. coming: the installations that
  // took their room and whose image is not there yet. It only changes in this line, so a count sees every image once.
  let coming = 0, roomLine = Promise.resolve();
  const forRoom = fn => { const p = roomLine.catch(() => {}).then(fn); roomLine = p; return p; };
  // A failed list may be tried again after an hour, or after two minutes when the server only had no room for it.
  const stale = (st, now) => st.state === 'failed' && now - st.at > (noRoom.has(st) ? 120000 : 3600000);
  const buildLog = name => docker('GET', `/containers/${name}/logs?stdout=1&stderr=1&tail=40`, undefined, true).then(b => unframe(b).slice(-3000), () => '');
  // Removes images with extra software that no sandbox uses: those made on a sandbox image that is gone or has
  // changed since (no environment can ask for them again), those nobody asked for in BUILT_KEEP_DAYS, and, when room
  // is needed, the ones unused longest. Returns how many are left.
  async function cleanBuilt(need = 0) {
    const all = await docker('GET', `/images/json?filters=${encodeURIComponent(JSON.stringify({ label: ['sleutel.built=1'] }))}`);
    const used = new Set((await docker('GET', '/containers/json?all=1')).map(c => c.ImageID));
    const bases = new Set([...(await images()).values()].map(x => x.print).filter(Boolean));
    const orphan = im => { const base = (im.Labels || {})['sleutel.base']; return !!base && bases.size > 0 && !bases.has(base); };
    const tagOf = im => ((im.RepoTags || []).find(t => t.startsWith(BUILT + ':')) || '').slice(BUILT.length + 1);
    const last = im => builtUse.get(tagOf(im)) || Math.max(BORN, im.Created * 1000);   // unknown after a restart: counted from then
    let left = all.length;
    for (const im of all.filter(im => !used.has(im.Id)).sort((a, b) => orphan(b) - orphan(a) || last(a) - last(b))) {
      if (!orphan(im) && clock() - last(im) <= BUILT_KEEP_DAYS * 86400000 && left + need <= MAX_BUILT) continue;
      await docker('DELETE', `/images/${im.Id}`).then(() => { left--; }, () => {});
    }
    return left;
  }
  async function build(spec, st) {
    const b = spec.build, name = `sbx-build-${b.hash}`, mb = 1048576;
    let counted = false;                             // this installation is one of those coming
    try {
      await forRoom(async () => {
        if (await cleanBuilt(1 + coming) + coming >= MAX_BUILT) throw fail(507, `The server keeps at most ${MAX_BUILT} images with extra software, and all of them are in use by sandboxes${coming ? ' or being installed' : ''}. Remove sandboxes that are not needed any more.`);
        const free = freeMb(); if (free != null && free < MIN_FREE + 1024) throw fail(507, 'The disk of the server is nearly full, so the extra software cannot be installed right now.');
        coming++; counted = true;
      });
      await docker('DELETE', `/containers/${name}?force=1&v=1`).catch(() => {});             // left by a runner that was stopped halfway
      const mem = Math.min((await memLimits()).one, 2048);
      await docker('POST', `/containers/create?name=${name}`, {
        Image: b.baseId, User: '0:0', WorkingDir: '/', Cmd: ['/bin/sh', '-c', BUILD_SH],
        Env: buildEnv(b),
        Labels: { 'sleutel.sandbox.image': '', 'sleutel.runner': INSTANCE },   // the image made from this is not one to pick from the list
        HostConfig: {
          NetworkMode: NET, Init: true, CapDrop: ['ALL'], CapAdd: ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID', 'SETGID', 'SETUID', 'KILL', 'SYS_CHROOT', 'SETFCAP'], SecurityOpt: ['no-new-privileges'],
          Memory: mem * mb, MemorySwap: mem * mb, NanoCpus: Math.round(MAX_CPUS * 1e9), PidsLimit: 512,
          LogConfig: { Type: 'json-file', Config: { 'max-size': '2m', 'max-file': '1' } }, RestartPolicy: { Name: 'no' },
        },
      });
      await docker('POST', `/containers/${name}/start`);
      const until = clock() + BUILD_MAX_MIN * 60000;
      let info, why = '';
      for (;;) {
        await sleep(1000);
        info = await docker('GET', `/containers/${name}/json`);
        st.log = await buildLog(name);
        if (!info.State.Running) break;
        const f = freeMb();
        why = clock() > until ? `installing took longer than ${BUILD_MAX_MIN} minutes` : f != null && f < MIN_FREE ? 'the disk of the server is nearly full' : '';
        if (why) { await docker('POST', `/containers/${name}/kill`).catch(() => {}); throw fail(500, `Stopped, because ${why}.`); }
      }
      if (info.State.ExitCode !== 0) { Object.assign(st, { state: 'failed', code: info.State.ExitCode, at: clock() }); return; }
      const changes = [`USER ${USER}`, 'WORKDIR /workspace', 'CMD ["sleep","infinity"]', 'LABEL sleutel.built=1', `LABEL sleutel.base=${b.basePrint}`].map(c => 'changes=' + encodeURIComponent(c)).join('&');
      await docker('POST', `/commit?container=${name}&repo=${BUILT}&tag=${b.hash}&${changes}`, {}, false, { ms: BUILD_MAX_MIN * 60000 });   // a large image takes a while
      await forRoom(() => { coming--; counted = false; });           // the image is there now: it counts as one of them
      builds.delete(b.hash);
    } catch (e) {
      // A refusal of the runner's own says what happened as it is; anything else (Docker did not answer in time, docker.js) is logged and said after the words of a failed install.
      const ours = Number.isInteger(e.code) && e.status !== 504;
      if (!ours) log('build', e.message);
      if (e.code === 507) noRoom.add(st);
      Object.assign(st, { state: 'failed', code: 1, at: clock(), log: (st.started && st.log ? st.log.trimEnd() + '\n' : '') + '== ' + (ours ? e.message : 'The software could not be installed: ' + String(e.message).slice(0, 200)) });
    } finally {
      if (counted) forRoom(() => { coming--; });                      // no image comes of it; before the next count (next())
      await docker('DELETE', `/containers/${name}?force=1&v=1`).catch(() => {});
    }
  }
  // Starts what waits while there is a place, and tells each list that still waits where it is in the line.
  function next() {
    while (going.size < RUNNING_MAX && waiting.length) {
      const e = waiting.shift();
      going.add(e); delete e.st.place;
      Object.assign(e.st, { state: 'running', started: true, log: '' });
      build(e.spec, e.st).catch(() => {}).then(() => { going.delete(e); next(); });   // build says how it went in st
    }
    waiting.forEach(({ st }, i) => Object.assign(st, { place: i + 1, log: `Waiting until the software of other environments is installed. This one is ${i ? `number ${i + 1}` : 'next'} in line.` }));
  }
  // null when the image of this environment is there, else how installing its software stands. owner: the user who
  // asks; the same list asked for again, by anybody, is the same installation, and only counts for the first.
  async function builtReady(spec, owner) {
    const b = spec.build; builtUse.set(b.hash, clock());
    if (await docker('GET', `/images/${spec.ref}/json`).catch(gone)) return null;
    let st = builds.get(b.hash);
    // What failed would fail the same way at once, and take one of the two places for minutes each time: it is tried
    // again after an hour. A list the server had no room for is tried again after two minutes: the answer told the
    // user how to make room, and nothing was installed.
    if (st && !stale(st, clock())) return st;
    if ([...going, ...waiting].filter(e => e.owner === owner).length >= PER_USER) throw fail(429, `The server is already installing extra packages for ${PER_USER} of your environments. Try again when one of them is done.`);
    if (going.size >= RUNNING_MAX && waiting.length >= WAITING_MAX) throw fail(429, 'The server is busy installing; try again in a few minutes.');
    st = { state: 'waiting', at: clock(), code: 0, started: false, log: '' };
    builds.set(b.hash, st); waiting.push({ spec, st, owner });
    next();
    return st;
  }
  // For the clean-up that runs every minute (now: the time that pass began): failed lists that would be tried again
  // by now, also when nobody asks for them again; containers that were installing software for a runner that is
  // gone; and images with software nobody uses.
  async function tidy(now) {
    for (const [h, st] of builds) if (stale(st, now)) builds.delete(h);
    const left = await docker('GET', `/containers/json?all=1&filters=${encodeURIComponent(JSON.stringify({ name: ['sbx-build-'] }))}`).catch(() => []);
    for (const c of left) {
      if (!nameOf(c).startsWith('sbx-build-')) continue;
      const st = builds.get(nameOf(c).slice('sbx-build-'.length)), mine = (c.Labels || {})['sleutel.runner'] === INSTANCE;
      // One of this start that is not known as running is a left-over. One of another start may belong to a second
      // runner on the same Docker (a test machine): that one only goes when it is older than installing may take.
      if (mine ? !(st && st.state === 'running') : now - c.Created * 1000 > (BUILD_MAX_MIN + 5) * 60000) await docker('DELETE', `/containers/${c.Id}?force=1&v=1`).catch(() => {});
    }
    if (MAX_BUILT > 0) await cleanBuilt().catch(() => {});
  }
  return { builtReady, tidy };
};
