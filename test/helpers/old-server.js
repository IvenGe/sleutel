'use strict';
// The API of the version before, started on a data folder of the test's choosing: for the rollback tests (spec 7.7:
// "Release 1 → today's code: today's server reads rev and data from the heads and ignores the rest").
//
//   const old = await startOld({ ref: OLD.main, dir });   // then call(old, ...) as with any API of api-proc.js
//
// The code is taken from git: `git archive <ref> api` gives api/server.js and everything it needs (one file in
// the old layout, api/lib/ in the new one), unpacked into a folder of its own once per ref. The refs are commits,
// not branch names, so that they keep meaning "the version before" after this package is merged:
//   main  4993912  the main branch when the sync package began (one file);
//   base  ed2a796  the commit the sync package started from (api/lib/);
//   solid bae6b0b  the solid branch the server part of Release 1 was built on;
//   today 1961376  main as installations run it now (they update themselves from main), with part A's repair at the
//                  first request and the file store: what the updater goes back to when an install of Release 1 fails.
//                  The base of this branch: move it when main moves.
// A checkout without git, or without these commits, skips the tests that need them (available() says why).
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const { ROOT, startApi } = require('./api-proc');

const OLD = { main: '4993912', base: 'ed2a796', solid: 'bae6b0b', today: '1961376' };
const unpacked = new Map();

// '' when the code of ref can be had, else the reason why not (for { skip }).
function available(ref) {
  try { execFileSync('git', ['-C', ROOT, 'cat-file', '-e', ref + ':api/server.js'], { stdio: 'ignore' }); return ''; }
  catch { return `the code of ${ref} is not in this checkout (git, or that commit, is missing)`; }
}
// The folder with that version's api/, made once per ref and process.
function codeOf(ref) {
  if (unpacked.has(ref)) return unpacked.get(ref);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleutel-old-' + ref + '-'));
  const tar = execFileSync('git', ['-C', ROOT, 'archive', '--format=tar', ref, 'api'], { maxBuffer: 256 * 1024 * 1024 });
  execFileSync('tar', ['-x', '-C', dir], { input: tar });
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  unpacked.set(ref, dir);
  return dir;
}
// Starts the API of ref on dir (a data folder), as api-proc's startApi does for this checkout's.
function startOld({ ref = OLD.main, dir, env = {}, clock } = {}) {
  return startApi({ server: path.join(codeOf(ref), 'api', 'server.js'), dir, env, clock });
}

module.exports = { OLD, available, codeOf, startOld };
