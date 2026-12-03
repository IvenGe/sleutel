'use strict';
// The setup and start scripts of an environment: starting them, telling how they stand, and their log.
// The scripts run in the background, as one "boot job" per start of the container, because setting up can take
// much longer than one request may. Its state lives in the sandbox: TMP is emptied at every start, KEEP is part of
// the home folder and so stays with a workspace on disk.
// This part does not decide when a sandbox is ready for a command; run.js does, with what this part tells.
const { TMP, KEEP } = require('./sandbox');
const { hash } = require('./util');

const BOOT_SH = `# Written by the Sleutel runner: the setup script (once per workspace), then the start script (every start).
# Both run in a login shell and stop at the first command that fails.
cd /workspace || exit 1
K=${KEEP}; T=${TMP}
if [ -f $T/setup.todo ]; then
  echo "== Setting up this environment"
  bash -lc 'set -e; . "$0"' $K/setup.sh; rc=$?
  if [ $rc -ne 0 ]; then echo "== The setup script stopped with exit code $rc"; cp $T/boot.log $K/setup.log 2>/dev/null; exit $rc; fi
  cp $T/setup.todo $K/setup.sha; rm -f $T/setup.todo
  echo "== Setup finished"
  cp $T/boot.log $K/setup.log 2>/dev/null
fi
if [ -s $T/start.sh ]; then
  echo "== Running the start script"
  bash -lc 'set -e; . "$0"' $T/start.sh; rc=$?
  if [ $rc -ne 0 ]; then echo "== The start script stopped with exit code $rc"; exit $rc; fi
fi
exit 0
`;

// exec, put: run a program in a sandbox, write a file there (exec.js). userEnv(spec): the variables the user's
// scripts see (spec.js). owned(owner, box): the sandbox when it is this user's, else a 404 (inventory.js).
// SETUP_MAX_MIN: how long the scripts may take. clock(): the time now. sleep(ms): waits.
// Returns { boot, bootState, waitBoot, bootLog }.
module.exports = function createSetup({ exec, put, userEnv, owned, SETUP_MAX_MIN, clock, sleep }) {
  async function boot(name, spec) {
    const r = await exec(name, ['sh', '-c', `[ -f ${TMP}/boot.pid ] && echo started; cat ${KEEP}/setup.sha 2>/dev/null`], { limit: 4096 });
    const lines = r.stdout.toString().split('\n').map(x => x.trim()).filter(Boolean);
    if (lines[0] === 'started') return;                       // this start of the container already has its boot job
    const todo = !!spec.setup.trim() && !lines.length;        // set up once; a changed script runs again after a rebuild
    if (!todo && !spec.start.trim()) return;
    if (todo) { await put(name, `${KEEP}/setup.sh`, spec.setup); await put(name, `${TMP}/setup.todo`, hash(spec.setup).slice(0, 16) + '\n'); }
    await put(name, `${TMP}/start.sh`, spec.start.trim() ? spec.start : '');
    await put(name, `${TMP}/boot.sh`, BOOT_SH);
    await exec(name, ['bash', '-c', `echo $$ > ${TMP}/boot.pid; timeout -k 10 ${SETUP_MAX_MIN * 60} bash ${TMP}/boot.sh > ${TMP}/boot.log 2>&1; echo $? > ${TMP}/boot.exit`], { detach: true, env: userEnv(spec) });
  }
  // none: nothing to run / running / ok / failed (with the exit code). told: the failure was already reported once.
  async function bootState(name) {
    const r = await exec(name, ['sh', '-c', `cd ${TMP} 2>/dev/null || { echo none; exit 0; }
if [ ! -f boot.exit ] && [ -f boot.pid ] && ! kill -0 "$(cat boot.pid)" 2>/dev/null; then sleep 1; [ -f boot.exit ] || echo 137 > boot.exit; fi
if [ -f boot.exit ]; then echo "done $(cat boot.exit)"; elif [ -f boot.pid ]; then echo running; else echo none; fi
[ -f boot.told ] && echo told || echo untold
tail -c 3000 boot.log 2>/dev/null`], { limit: 8192 });
    const text = r.stdout.toString('utf8'), nl1 = text.indexOf('\n'), nl2 = text.indexOf('\n', nl1 + 1);
    const first = (nl1 < 0 ? text : text.slice(0, nl1)).trim(), m = /^done (-?\d+)/.exec(first), log = nl2 < 0 ? '' : text.slice(nl2 + 1);
    if (m) return +m[1] === 0 ? { state: 'ok', log } : { state: 'failed', code: +m[1], log, told: text.slice(nl1 + 1, nl2).trim() === 'told' };
    return { state: first === 'running' ? 'running' : 'none', log };
  }
  async function waitBoot(name, ms) {
    const until = clock() + ms;
    for (;;) { const s = await bootState(name); if (s.state !== 'running' || clock() >= until) return s; await sleep(1500); }
  }
  // What the scripts wrote, for the page that shows it: of this start, or else what was kept of the setup.
  async function bootLog({ owner, box }) {
    const info = await owned(owner, box);
    if (!info.State.Running) return { state: 'stopped', log: '' };
    const bs = await bootState(box);
    if (bs.log) return { state: bs.state, code: bs.code, log: bs.log };
    const kept = await exec(box, ['sh', '-c', `tail -c 3000 ${KEEP}/setup.log 2>/dev/null`], { limit: 8192 });
    return { state: bs.state, log: kept.stdout.toString('utf8') };
  }
  return { boot, bootState, waitBoot, bootLog };
};
