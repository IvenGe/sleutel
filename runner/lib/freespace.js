'use strict';
// How much room the disk of the server has left. Reading that costs nothing, so it can be asked every second.
const fs = require('fs');

// PROBE: any folder on the disk that holds Docker's volumes. Returns freeMb(): megabytes free, or null when the
// folder cannot be read (then workspaces on disk are not installed on this server).
module.exports = function createFreeSpace({ PROBE }) {
  return function freeMb() { try { const s = fs.statfsSync(PROBE); return Math.floor(Number(s.bavail) * Number(s.bsize) / 1048576); } catch { return null; } };
};
