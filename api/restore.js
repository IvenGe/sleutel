'use strict';
// Puts a nightly copy of the data folder back (lib/restore.js), while sleutel_api is stopped (README, Nightly copy of the
// data). In the image of the API, as its own user (never --user 0, so that what it puts back belongs to the API):
//   docker run --rm --network none -v sleutel_data:/data -v sleutel_backups:/backups sleutel-api node restore.js 2026-12-30
//   ... node restore.js 2026-12-30 <32 hex>    one person (users/<32 hex>, the start of the sha256 of their address)
//   ... node restore.js undo                    what a restore that did not finish left, put back as it was before (or,
//                                               when only its clean-up at the end stopped, what it left taken away)
// DATA_DIR (default /data), BACKUP_DIR (default /backups) and FILES_MIN_FREE_MB (default 2048, as the API reads it: the
// room the restore leaves free on the disk; the server's own value, of /etc/sleutel/api.env, is given with -e). Says what it
// did in counts; exits 1 when it did not do it, or when what a run left could not all be taken away at its end.
const fs = require('fs');
const path = require('path');
const createFiles = require('./lib/files');
const { createRestore } = require('./lib/restore');

const MiB = 1024 * 1024;
const whole = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(0, n) : d; };
// The free bytes of the disk of a folder, as the API's user may use them (file-store.js free); Infinity when unknown.
function free(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    try { const s = fs.statfsSync(d); return s.bavail * s.bsize; }
    catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') return Infinity; }
    if (d === path.dirname(d)) return Infinity;
  }
}

async function main(args, env) {
  const [what, person, ...more] = args;
  if (!what || more.length || (what === 'undo' && person !== undefined)) {
    console.error('Use: node restore.js <day> to put everyone back as on the night of <day> (as 2026-12-30), node restore.js <day> <32 hex> for one person, or node restore.js undo after a restore that did not finish.');
    return 1;
  }
  const files = createFiles({ now: Date.now, pid: process.pid });
  const r = createRestore({ dataDir: env.DATA_DIR || '/data', backupDir: env.BACKUP_DIR || '/backups', files, now: Date.now, free,
    minFree: whole(env.FILES_MIN_FREE_MB, 2048) * MiB, uid: typeof process.getuid === 'function' ? process.getuid() : -1 });
  try {
    const done = what === 'undo' ? await r.undo() : await r.restore({ day: what, person });
    console.log(done.said);
    return 0;
  } catch (e) {
    // Never the message of an error of the disk: it names a path, and one under users/ names an account.
    console.error(e && e.said ? e.said : `The restore stopped (${e && typeof e.code === 'string' ? e.code : 'error'}).`);
    return 1;
  }
}

main(process.argv.slice(2), process.env).then(code => { process.exitCode = code; });
