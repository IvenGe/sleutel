'use strict';
const path = require('node:path');
// One command of the user, from the request to its answer: the image with the environment's extra software first,
// then the sandbox, the files that came along, the scripts of the environment, and then the command itself, with
// a time limit and a way to stop it. It also says what happened when things went wrong on the way (the workspace
// over its disk limit, the sandbox out of processes, the network proxy refusing a host).
const { boxName, commandSec, TMP } = require('./sandbox');
const { fail } = require('./util');

// Stops a command that is running: its shell wrote "<mark> <pid>" before it became "timeout", which leads a process
// group of its own. The whole group gets the signal, so what the command started in the foreground goes with it;
// jobs of the "job" helper have a group of their own and stay.
const STOP_SH = `i=0; p=
while [ $i -lt 30 ]; do { read -r m p < "$1"; } 2>/dev/null; [ "$m" = "$2" ] && break; p=; sleep 0.1; i=$((i+1)); done
case "$p" in ''|*[!0-9]*) exit 0;; esac
kill -TERM "-$p" 2>/dev/null || kill -TERM "$p" 2>/dev/null
exit 0`;

// exec: runs a program in a sandbox. ensure(owner, session, spec): the sandbox, made or started when needed
// (boxes.js). builtReady(spec, owner): how the image with extra software stands (software.js). bootState, waitBoot:
// how the scripts stand (setup.js). putFiles, outFiles: files in and out (files.js). diskReport, diskWhy: the watch
// on a workspace on disk (disk.js). crowded, sweep: a sandbox out of processes (sweep.js). boot(name, spec): starts
// the scripts of an environment that are due (setup.js). nets: the kinds of
// network. userEnv(spec): the variables the user's commands see. boxEnv(name): the variables Docker says the sandbox
// was made with (its image's PATH among them). disks, started, lastUse, replaced: what the runner remembers per
// sandbox. clock(): the time now. randomHex(n): n random bytes as text.
// Returns run(b, spec, ctl): b is the request, spec the checked environment.
// A plain run (below) looks programs up in the folders of its image. A command starts with the PATH of the system
// (exec.js), and only the login profile put the image's own back, so it is read from the settings of the sandbox
// (boxEnv), which no command can change, and cut down by name (plainPathOf): without the folders a sandbox can write
// (its home, /workspace, /tmp …) and every name that is not a whole folder. /bin/sh then keeps (into P) only the
// folders the user can neither write nor own (an owner can make a folder writable again), in folders of which the same
// holds, up to /. With nothing left, the folders of
// Debian. Globs stay off for the words.
const PLAIN_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const WRITABLE = /^(?:\/home|\/workspace|\/tmp|\/var\/tmp|\/dev\/shm|\/run)(?:\/|$)/;
// A name is read as the folder it names (//home is /home, a trailing / goes), and none under /proc: those name other
// folders (/proc/self/root/home is /home).
const plainPathOf = env => {
  const line = (Array.isArray(env) ? env : []).find(x => typeof x === 'string' && x.startsWith('PATH='));
  const dirs = (line ? line.slice(5).split(':') : []).filter(d => d.startsWith('/') && !d.includes('..')).map(d => path.posix.normalize(d).replace(/(.)\/$/, '$1'));
  return [...new Set(dirs.filter(d => !WRITABLE.test(d) && !/^\/proc(?:\/|$)/.test(d)))].join(':');
};
const PLAIN_NAMES = "''|[!/]*|*..*|/home|/home/*|/workspace|/workspace/*|/tmp|/tmp/*|/var/tmp|/var/tmp/*|/dev/shm|/dev/shm/*|/run|/run/*|/proc|/proc/*";
const PLAIN_WALK = 'e=$d; while [ -n "$e" ]; do { [ -w "$e" ] || [ -O "$e" ]; } && continue 2; e=${e%/*}; done; ';
// names: whether the names are cut down first (always, but for the test of the walk alone).
const plainSh = (names = true) => 'set -f; P=; IFS=:; for d in $2; do ' + (names ? `case "$d" in ${PLAIN_NAMES}) continue;; esac; ` : '') + PLAIN_WALK + 'P="$P${P:+:}$d"; done; unset IFS; ';
const PLAIN_PATH_SH = plainSh();
// Variables that make a program load or run other files than its own: a plain run starts without them, whoever set them
// (the environment's Variables). LD_PRELOAD works on the first program already, so they go before /bin/sh starts.
const NOT_PLAIN = /^(?:LD_[A-Za-z0-9_]*|GCONV_PATH|BASH_ENV|ENV|SHELLOPTS|BASHOPTS|PS4|BASH_XTRACEFD|IFS)=/;
// Docker did not answer in time (docker.js: status 504) before the command started: its sandbox or the program itself
// was never made, so the command did not run, and the answer says so (the page then never says it may have run). Once
// the command started, a Docker that stops answering proves nothing of the kind: that error goes on as it is.
const NOT_RUN = 'The sandbox computer did not answer in time (Docker is busy or stuck), so the command did not run. Try again in a moment.';
const notRun = (e, at) => (e && e.status === 504 && !Number.isInteger(e.code) && !at.ran ? fail(504, NOT_RUN) : e);
module.exports = function createRun({ exec, ensure, builtReady, bootState, waitBoot, putFiles, outFiles, diskReport, diskWhy, crowded, sweep, nets, userEnv,
  boxEnv = async () => [], boot = async () => '', disks, started, lastUse, replaced, clock, randomHex }) {
  // The one who asked can leave while a command waits or runs (the user pressed Stop, the page was closed). ctl says
  // so: { gone, stop }. A command that has not started is then not started, and one that runs is stopped. ctl.came:
  // when the request came in, before it waited for its turn; the time it may take in all counts from then.
  const cancelled = ctl => { if (ctl && ctl.gone) throw fail(499, 'The request was cancelled.'); };
  // A sandbox that was removed or made again since its chat last heard from it (boxes.js, cleanup.js noted why): the
  // answer from the sandbox that ends the next request says so, once, as replaced: { reason, jobs }. Its jobs stopped
  // with it, and its files may be gone, which the chat would otherwise only find out by surprise. Some answers do not
  // end the request: after resend, and after setup 'running' or 'ready', the page asks again at once and keeps only
  // the last answer (web/app/sandbox/tool.js, terminal.js); so does one that asks the page to ask first (ask). They
  // leave the note for the next answer, and so does an
  // answer the caller left before (ctl.gone): it reaches nobody. All chats of a user that pick a shared environment
  // use one sandbox, so its note goes to the first of them that runs a command there.
  const told = (name, a, ctl) => {
    const n = replaced.get(name), ends = !a.resend && !a.ask && a.setup !== 'running' && a.setup !== 'ready';
    if (n && ends && !(ctl && ctl.gone)) { replaced.delete(name); a.replaced = { reason: n.reason, jobs: n.jobs }; }
    return a;
  };
  async function run(b, spec, ctl) {
    const name = boxName(b.owner, spec, b.session);
    cancelled(ctl);
    if (spec.build) {                                           // its image first; the command waits, like during a setup script
      const st = await builtReady(spec, b.owner);
      if (st) return { env: spec.id, step: 'image', setup: st.state === 'failed' ? 'failed' : 'running', ...(st.state === 'failed' ? { code: st.code } : {}), ...(st.place ? { place: st.place } : {}), log: st.log };
    }
    const at = { ran: false };                                  // whether the command started (notRun)
    try { return told(name, await runOnce(b, spec, false, ctl, at), ctl); }
    catch (e) {
      const w = disks.get(name);
      if (w && w.killed) throw fail(507, `The sandbox was stopped because ${diskWhy(w)}. The files in it are kept.`);
      e = notRun(e, at);
      if (Number.isInteger(e.code) || !(await crowded(name))) throw e;
      await sweep(name, spec, { plain: b.plain === true });     // the command had not started yet
      const a = await runOnce(b, spec, true, ctl, at).catch(x => { throw notRun(x, at); });
      return told(name, a.ask ? { ...a, swept: true } : a, ctl);   // asked to be asked about: it still says it swept
    }
  }
  async function runOnce(b, spec, swept, ctl, at) {
    const plain = b.plain === true;
    const began = (ctl && ctl.came) || clock(), { name, gen, up } = await ensure(b.owner, b.session, spec, { plain });
    const about = { box: name, env: spec.id, gen, up }, w = disks.get(name);
    // The client left files out because it sent them before, but to a workspace that is gone by now: ask for them.
    if (+b.has > 0 && b.gen !== gen) return { ...about, resend: true };
    // Files that cannot be put in (/workspace/data is not a folder, the workspace is full) do not stop the command: it
    // may be the one that clears the way. Every answer to this request says so, and filesIn: false tells the page
    // that they are not in the sandbox, so it sends them again with the next command.
    const missed = b.files && b.files.length ? await putFiles(name, b.files) : '';
    if (missed) Object.assign(about, { filesIn: false, notes: [missed] });
    b.files = null; if (ctl && ctl.filesIn) ctl.filesIn();               // done with them: their memory is free
    const t = commandSec(b);
    // Scripts first. Waiting for them and running the command must fit in one request together; if not, the
    // command is left for the next request, so that every request ends in time.
    const st = started.get(name);
    // Scripts that are due (a plain run made or cleaned out this sandbox, lib/boxes.js and lib/sweep.js) run in a login
    // shell: a plain run asks the page to ask about its command first (ask: 'scripts') and runs nothing; a command that
    // was asked about starts them here, and waits for them below as after any start.
    if (st && st.bootDue) {
      if (plain) return { ...about, ask: 'scripts' };
      await boot(name, spec); st.bootDue = false;
    }
    if (st && !st.booted) {
      // What the scripts could not reach is the first thing to know when they fail.
      const refused = () => { const hosts = nets.get(spec.net).refused(name, st.since); return hosts.length ? { blocked: hosts } : {}; };
      let bs = await bootState(name);
      if (bs.state === 'running') {
        bs = await waitBoot(name, 20000); lastUse.set(name, clock());
        if (bs.state === 'running' || (bs.state !== 'failed' && clock() - began + t * 1000 > 85000)) return { ...about, setup: bs.state === 'running' ? 'running' : 'ready', log: bs.log, ...refused() };
      }
      if (bs.state === 'failed' && !bs.told) { await exec(name, ['touch', `${TMP}/boot.told`]); return { ...about, setup: 'failed', code: bs.code, log: bs.log, ...refused() }; }
      st.booted = true;
    }
    // The command starts in the start folder of the environment, or in /workspace when that folder is not there (yet).
    const script = (spec.workdir !== '/workspace' ? `cd '${spec.workdir}' 2>/dev/null\n` : '') + String(b.command);
    // The shell only notes who it is (without starting anything, which a sandbox that is out of processes could not) and then becomes "timeout".
    const mark = randomHex(8), pidFile = `${TMP}/cmd.pid`;
    const t0 = clock();
    let from = t0;                                                       // when the last try began
    // A command the page let through without a question, because it starts with words kept in its environment (plain:
    // true), runs without the login profile and the start files of bash, with the PATH of its image without the folders
    // the sandbox can write (plainPathOf, PLAIN_PATH_SH) and without the variables of NOT_PLAIN; every program on its way is named by
    // its folder. What an earlier command planted (a program of the same name in ~/.local/bin, a function in
    // ~/.bash_profile, a library LD_PRELOAD names) then does not run in its place.
    const shell = plain
      ? ['/bin/sh', '-c', `{ echo "${mark} $$" > ${pidFile}; } 2>/dev/null; ${PLAIN_PATH_SH}exec /usr/bin/timeout -k 3 "$0" /usr/bin/env -u BASH_ENV -u ENV PATH="\${P:-${PLAIN_PATH}}" /bin/bash --noprofile --norc -c "$1"`]
      : ['sh', '-c', `{ echo "${mark} $$" > ${pidFile}; } 2>/dev/null; exec timeout -k 3 "$0" bash -lc "$1"`];
    const env = plain ? userEnv(spec).filter(x => !NOT_PLAIN.test(x)) : userEnv(spec);
    const args = plain ? [String(t), script, plainPathOf(await boxEnv(name).catch(() => []))] : [String(t), script];
    const go = async () => { from = clock(); const x = await exec(name, [...shell, ...args], { timeoutMs: (t + 15) * 1000, env }); at.ran = true; return x; };
    cancelled(ctl);
    if (ctl) ctl.stop = () => { ctl.stop = null; exec(name, ['sh', '-c', STOP_SH, '_', pidFile, mark], { limit: 256, timeoutMs: 15000 }).catch(() => {}); };
    let r;
    try { r = await go(); } finally { if (ctl) ctl.stop = null; }
    if (!swept && r.exit && /fork/.test(r.stderr) && /Resource temporarily unavailable|Cannot allocate memory/.test(r.stderr) && await crowded(name)) {
      const untouched = r.exit === 125 && !r.stdout.length;     // "timeout" itself could not start the command
      await sweep(name, spec, { plain }); swept = true;
      // A plain command that never started, in a sandbox whose scripts the sweep left due (sweep.js): it waits for
      // them like any command, and they start only for one that was asked about.
      if (untouched && plain && st && st.bootDue) return { ...about, ask: 'scripts', swept: true };
      if (untouched && !(ctl && ctl.gone)) { at.ran = false; r = await go(); }
    }
    // A command that ignores TERM is killed three seconds after its time was up, and then ends with 137, as one that was
    // killed because it needed more memory than the sandbox has. Only the first ran for its whole time.
    const outOfTime = r.exit === 124 || r.late || (r.exit === 137 && clock() - from >= t * 1000);
    lastUse.set(name, clock());
    const disk = w ? await diskReport(w) : null, killed = !!(w && w.killed);
    const blocked = nets.get(spec.net).refused(name, t0), out = killed ? { files: [] } : await outFiles(name).catch(() => ({ files: [] }));
    // notes: sentences for the user and the model about what went otherwise than asked, apart from the command itself.
    const notes = [...(about.notes || []), ...(out.note ? [out.note] : [])];
    return { ...about, stdout: r.stdout.toString('utf8'), stderr: r.stderr.toString('utf8'), exit: r.exit == null ? (killed ? 137 : 124) : r.exit, timedOut: !killed && outOfTime, cut: r.cut, ms: clock() - t0,
      files: out.files, ...(notes.length ? { notes } : {}), ...(disk ? { disk } : {}), ...(blocked.length ? { blocked } : {}), ...(swept ? { swept: true } : {}),
      // A sweep for a plain run leaves the scripts of the environment due (sweep.js): the page says so, not that they ran.
      ...(swept && plain && st && st.bootDue ? { scriptsDue: true } : {}) };
  }
  return run;
};
module.exports.PLAIN_PATH_SH = PLAIN_PATH_SH;
module.exports.plainPathOf = plainPathOf;
module.exports.plainSh = plainSh;
