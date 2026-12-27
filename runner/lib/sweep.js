'use strict';
// Cleaning out a sandbox that ran out of processes.
// A sandbox that has used up its processes (a runaway command) cannot even be asked to clean up. This one process
// stops everything in it except what the runner started with the container, which is all that is in session 1.
const { TMP } = require('./sandbox');
const { fail } = require('./util');

const SWEEP = `import os, signal, time
me = os.getpid()
for _ in range(60):
    left = 0
    for p in os.listdir('/proc'):
        if not p.isdigit() or int(p) in (1, me): continue
        try:
            if int(open('/proc/' + p + '/stat').read().rsplit(')', 1)[1].split()[3]) == 1: continue
            os.kill(int(p), signal.SIGKILL); left += 1
        except Exception: pass
    if not left: break
    time.sleep(0.05)
`;

// docker: one request to Docker. exec: runs a program in a sandbox. boot(name, spec): starts the scripts of the
// environment (setup.js), or says they are due for a plain run. started: sandbox name -> what the runner knows about
// this start of its container.
// log(text): a line for the log of the server. Returns { crowded, sweep }.
module.exports = function createSweep({ docker, exec, boot, started, log }) {
  // Whether the sandbox has (nearly) used up the processes it may have.
  const crowded = name => docker('GET', `/containers/${name}/stats?stream=false&one-shot=true`).then(x => { const p = x.pids_stats || {}; return p.limit > 0 && p.current >= p.limit - 2; }, () => false);
  // how.plain: the command it is for was let through by a kept prefix (lib/run.js): the scripts are then not started
  // again but noted as due, as they run in a login shell, and that command is asked about first.
  async function sweep(name, spec, how = {}) {
    log(`sweep: ${name} was out of processes`);
    // Isolated (-I: no folder of the user on its path, no user site packages, no PYTHON variables), and from /: with
    // -c Python looks for modules in the folder it starts in first, and /workspace is the user's (a signal.py there).
    const r = await exec(name, ['python3', '-I', '-c', SWEEP], { limit: 256, timeoutMs: 20000, dir: '/' }).catch(() => null);
    if (!r || r.exit !== 0) {                                   // an image without Python: start the container again instead
      started.delete(name); await docker('POST', `/containers/${name}/restart?t=1`).catch(() => {});
      throw fail(503, 'The sandbox had run out of processes and was restarted. Run the command again.');
    }
    // What the start script had started is gone too: run it again.
    await exec(name, ['rm', '-f', `${TMP}/boot.pid`, `${TMP}/boot.exit`, `${TMP}/boot.told`]);
    const st = started.get(name); if (st) st.booted = false;
    const due = await boot(name, spec, how);
    if (st) st.bootDue = due === 'due';
  }
  return { crowded, sweep };
};
