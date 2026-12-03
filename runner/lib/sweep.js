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
// environment (setup.js). started: sandbox name -> what the runner knows about this start of its container.
// log(text): a line for the log of the server. Returns { crowded, sweep }.
module.exports = function createSweep({ docker, exec, boot, started, log }) {
  // Whether the sandbox has (nearly) used up the processes it may have.
  const crowded = name => docker('GET', `/containers/${name}/stats?stream=false&one-shot=true`).then(x => { const p = x.pids_stats || {}; return p.limit > 0 && p.current >= p.limit - 2; }, () => false);
  async function sweep(name, spec) {
    log(`sweep: ${name} was out of processes`);
    const r = await exec(name, ['python3', '-c', SWEEP], { limit: 256, timeoutMs: 20000 }).catch(() => null);
    if (!r || r.exit !== 0) {                                   // an image without Python: start the container again instead
      started.delete(name); await docker('POST', `/containers/${name}/restart?t=1`).catch(() => {});
      throw fail(503, 'The sandbox had run out of processes and was restarted. Run the command again.');
    }
    // What the start script had started is gone too: run it again.
    await exec(name, ['rm', '-f', `${TMP}/boot.pid`, `${TMP}/boot.exit`, `${TMP}/boot.told`]);
    const st = started.get(name); if (st) st.booted = false;
    await boot(name, spec);
  }
  return { crowded, sweep };
};
