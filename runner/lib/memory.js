'use strict';
// How much memory sandboxes may have: one sandbox at most MAX_MEM_MB, all sandboxes together TOTAL_MEM_MB.
// Without those settings the limits follow the memory of this server, which Docker is asked for until it has told.
const { fail } = require('./util');

// docker: one request to Docker. MEM: what a sandbox gets by default. MAX_MEM, TOTAL_MEM: the two settings, or
// null when they are not set. Returns memLimits(): { one, total } in MB.
module.exports = function createMemory({ docker, MEM, MAX_MEM, TOTAL_MEM }) {
  let hostMem = null;
  // Not knowing is not remembered, and not taken for "no limit": that would let the sandboxes together be promised
  // more memory than the server has, until the runner restarts. A Docker that cannot be asked fails the request like
  // any other Docker error does; one that answers without the memory gets a 503. Either way it is asked again next time.
  async function serverMb() {
    if (hostMem != null) return hostMem;
    const mb = Math.floor(((await docker('GET', '/info')).MemTotal || 0) / 1048576);
    if (!(mb > 0)) throw fail(503, 'The server cannot tell how much memory it has right now, so no sandbox can be started. Try again in a minute.');
    return (hostMem = mb);
  }
  return async function memLimits() {
    const host = MAX_MEM != null && TOTAL_MEM != null ? 0 : await serverMb();
    const one = Math.max(MEM, MAX_MEM != null ? MAX_MEM : Math.min(4096, Math.floor(host / 2)));
    return { one, total: Math.max(one, TOTAL_MEM != null ? TOTAL_MEM : Math.floor(host * 0.6)) };
  };
};
