'use strict';
// Running one program inside a sandbox, the way every sandbox wants it: as the sandbox user, in /workspace, with
// the basic variables, and with a cap on how much output is kept. Also writing a small file into a sandbox.
// It does not decide what runs or when; the parts that prepare, run and clean up sandboxes use it for that.
const { USER, MAX_OUT, BASE_ENV, SYSTEM_PATH } = require('./sandbox');
const { envList } = require('./util');

// dockerExec(id, what, how): runs a program in a container (see docker.js). Returns { exec, put }.
module.exports = function createExec({ dockerExec }) {
  // how: { stdin, timeoutMs, limit, env (extra variables), detach }. Returns { stdout, stderr, cut, late, exit }.
  // The program and what it starts are looked up in the folders of the system (SYSTEM_PATH), also when the extra
  // variables name a PATH. The user's commands and scripts run in a login shell, which sets the image's PATH again.
  async function exec(id, cmd, { user = USER, limit = MAX_OUT, env, ...how } = {}) {
    return dockerExec(id, { Cmd: cmd, User: user, WorkingDir: '/workspace', Env: envList(BASE_ENV, env, [SYSTEM_PATH]) }, { limit, ...how });
  }
  const put = (id, file, text) => exec(id, ['sh', '-c', 'umask 022; cat > "$1"', '_', file], { stdin: Buffer.from(String(text)) });
  return { exec, put };
};
