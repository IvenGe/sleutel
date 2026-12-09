'use strict';
// The folder that the runner shares with the egress proxy (see egress.js): one folder per sandbox with "limited"
// network. The runner writes the list of allowed hosts there and reads what the proxy refused; the proxy makes the
// socket. This is the only part that touches that folder. It does not decide who gets the limited network.
const fs = require('fs');
const path = require('path');
const { BOX } = require('./sandbox');

// How long a command waits at most for the proxy to take over a changed list of hosts. It looks twice a second.
const TAKE_MS = 2000;

// EGRESS_DIR: the folder as this service sees it. EGRESS_HOST: the same folder as the host sees it (for mounting
// it into a sandbox); empty when the limited network is not installed. clock(): the time now, in milliseconds.
// sleep(ms): a promise that ends after ms.
module.exports = function createEgressDir({ EGRESS_DIR, EGRESS_HOST, clock, sleep }) {
  // "limited" needs the egress proxy: its folder must be shared with this container and the proxy must be running.
  function up() {
    if (!EGRESS_HOST) return false;
    try { return clock() - fs.statSync(path.join(EGRESS_DIR, '.alive')).mtimeMs < 15000; } catch { return false; }
  }
  // Writes the list of hosts of a sandbox for the proxy. When it replaced another list, the proxy still lets the old
  // one through until it looks again: wait until it says that it took the new one over (it writes the list it took to
  // "applied"), so that the command that follows already gets it. A new sandbox does not wait here: preparing it
  // waits until the proxy has opened its socket, which it does with the list (see nets.js).
  async function writePolicy(name, spec) {
    const dir = path.join(EGRESS_DIR, name), file = path.join(dir, 'policy.json'), text = JSON.stringify({ hosts: spec.hosts });
    fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
    let before = null; try { before = fs.readFileSync(file, 'utf8'); } catch {}
    if (before === text) return;
    fs.writeFileSync(file + '.tmp', text, { mode: 0o644 }); fs.renameSync(file + '.tmp', file);
    if (before === null) return;
    const taken = () => { try { return fs.readFileSync(path.join(dir, 'applied'), 'utf8') === text; } catch { return false; } };
    for (const until = clock() + TAKE_MS; !taken() && clock() < until;) await sleep(50);
  }
  // Destinations the egress proxy refused since a moment in time, for the answer to the model.
  function blockedSince(name, t0) {
    try {
      const seen = [];
      for (const l of fs.readFileSync(path.join(EGRESS_DIR, name, 'blocked.log'), 'utf8').split('\n')) { const [ts, host] = l.split(' '); if (+ts >= t0 && host && !seen.includes(host)) seen.push(host); }
      return seen.slice(0, 20);
    } catch { return []; }
  }
  // The folder of a sandbox that is gone. Only names of sandboxes: nothing else in the folder is ever removed.
  function remove(name) {
    if (BOX.test(name)) { try { fs.rmSync(path.join(EGRESS_DIR, name), { recursive: true, force: true }); } catch {} }
  }
  // Everything that is in the folder, by name.
  function names() { let dirs = []; try { dirs = fs.readdirSync(EGRESS_DIR); } catch {} return dirs; }
  return { installed: !!EGRESS_HOST, up, writePolicy, blockedSince, remove, names, hostPath: name => `${EGRESS_HOST}/${name}` };
};
