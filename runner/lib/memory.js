'use strict';
// How much memory sandboxes may have: one sandbox at most MAX_MEM_MB, all sandboxes together TOTAL_MEM_MB.
// Without those settings the limits follow the memory of this server, which Docker is asked for once.

// docker: one request to Docker. MEM: what a sandbox gets by default. MAX_MEM, TOTAL_MEM: the two settings, or
// null when they are not set. Returns memLimits(): { one, total } in MB.
module.exports = function createMemory({ docker, MEM, MAX_MEM, TOTAL_MEM }) {
  let hostMem = null;
  return async function memLimits() {
    if (hostMem == null) hostMem = await docker('GET', '/info').then(i => Math.floor((i.MemTotal || 0) / 1048576), () => 0);
    const one = Math.max(MEM, MAX_MEM != null ? MAX_MEM : hostMem ? Math.min(4096, Math.floor(hostMem / 2)) : 4096);
    return { one, total: Math.max(one, TOTAL_MEM != null ? TOTAL_MEM : hostMem ? Math.floor(hostMem * 0.6) : Infinity) };
  };
};
