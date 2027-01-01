'use strict';
// The settings of the runner: reads them from the environment variables it is handed and fills in the defaults.
// This is the only place that knows the names of those variables; it checks nothing else and starts nothing.
// The names in the result are the ones the rest of the code uses.

module.exports = function readConfig(env) {
  const envNum = (name, dflt) => { const v = env[name]; const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : dflt; };
  const IDLE_MIN = envNum('IDLE_MIN', 60), MEM = envNum('SANDBOX_MEM_MB', 1024), CPUS = envNum('SANDBOX_CPUS', 1);
  const MAX_DISK = envNum('MAX_DISK_MB', 10240), DOCKER_S = envNum('DOCKER_TIMEOUT_S', 60);
  return {
    PORT: envNum('PORT', 8790),
    SOCK: env.DOCKER_SOCK || '/var/run/docker.sock',
    TOKEN: env.RUNNER_TOKEN || '',
    IMAGE: env.SANDBOX_IMAGE || 'sleutel-sandbox',          // the "base" image
    NET: env.SANDBOX_NETWORK || 'sleutel_sandbox',          // network for "open"
    ALLOW_OPEN: env.ALLOW_OPEN_NET !== '0',
    EGRESS_DIR: env.EGRESS_DIR || '/egress',                 // shared with the egress proxy
    EGRESS_HOST: env.EGRESS_HOST_DIR || '',                  // the same folder as the host sees it; empty: no "limited"
    IDLE_MIN, MAX_IDLE: Math.max(IDLE_MIN, envNum('MAX_IDLE_MIN', 720)),
    MAX_PER_USER: envNum('MAX_PER_USER', 3),
    MEM, CPUS,
    MAX_CPUS: Math.max(CPUS, envNum('MAX_CPUS', 2)), MAX_PIDS: envNum('MAX_PIDS', 1024),
    // One sandbox may get at most MAX_MEM_MB, all sandboxes together TOTAL_MEM_MB. Not set (null): the limits
    // follow the memory of this server.
    MAX_MEM: envNum('MAX_MEM_MB', null), TOTAL_MEM: envNum('TOTAL_MEM_MB', null),
    MAX_DISK,                                                // per sandbox; 0 turns disk storage off
    MAX_USER_DISK: envNum('MAX_USER_DISK_MB', MAX_DISK * 3), // all workspaces of one user together
    MAX_STORED: envNum('MAX_WORKSPACES', 8),                 // workspaces on disk per user
    MIN_FREE: envNum('MIN_FREE_MB', 5120),                   // the server's disk must keep this much free
    PROBE: env.DISK_PROBE || '/probe',                       // any folder on the disk that holds Docker's volumes
    SETUP_MAX_MIN: envNum('SETUP_MAX_MIN', 30), JOB_MAX_MIN: envNum('JOB_MAX_MIN', 120),
    // Images with the extra packages of environments: how many the server keeps (0 turns extra packages off), how
    // long installing may take, and after how many days without use one is removed.
    MAX_BUILT: envNum('MAX_BUILT_IMAGES', 12), BUILD_MAX_MIN: envNum('BUILD_MAX_MIN', 20), BUILT_KEEP_DAYS: envNum('BUILT_KEEP_DAYS', 30),
    // How long a call to Docker may go without an answer before it ends (docker.js), in ms: DOCKER_TIMEOUT_S seconds,
    // a minute when it is not set or not above zero, never less than five seconds and never more than a day.
    DOCKER_MS: (DOCKER_S > 0 ? Math.min(86400, Math.max(5, DOCKER_S)) : 60) * 1000,
  };
};
