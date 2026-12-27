'use strict';
// Running one program inside a sandbox, the way every sandbox wants it: as the sandbox user, in /workspace, with
// the basic variables, and with a cap on how much output is kept. Also writing a small file into a sandbox.
// It does not decide what runs or when; the parts that prepare, run and clean up sandboxes use it for that.
const { USER, MAX_OUT, BASE_ENV, SYSTEM_PATH } = require('./sandbox');
const { envList } = require('./util');

// dockerExec(id, what, how): runs a program in a container (see docker.js). Returns { exec, put }.
module.exports = function createExec({ dockerExec }) {
  // how: { stdin, timeoutMs, limit, env (extra variables), detach, dir (the folder it starts in, /workspace when not
  // said) }. Returns { stdout, stderr, cut, late, exit }.
  // The program and what it starts are looked up in the folders of the system (SYSTEM_PATH), also when the extra
  // variables name a PATH. The user's commands and scripts run in a login shell, which sets the image's PATH again.
  async function exec(id, cmd, { user = USER, limit = MAX_OUT, env, dir = '/workspace', ...how } = {}) {
    return dockerExec(id, { Cmd: cmd, User: user, WorkingDir: dir, Env: envList(BASE_ENV, env, [SYSTEM_PATH]) }, { limit, ...how });
  }
  // What is in the way is taken away first: a file a command made read-only, or a link (which cat would follow). The
  // answer says whether it was written; the caller looks.
  const put = (id, file, text) => exec(id, ['sh', '-c', 'umask 022; rm -f -- "$1"; cat > "$1"', '_', file], { stdin: Buffer.from(String(text)) });
  return { exec, put };
};
