'use strict';
// The user's files on their way into and out of a sandbox: what is sent along with a command lands in
// /workspace/data, what a command leaves in /workspace/out is listed in its answer and can be fetched one by one.
const { fail } = require('./util');

// The largest file that can be fetched; outFiles lists only smaller ones.
const MAX_FILE = 50 * 1048576;

// exec: runs a program in a sandbox (exec.js). owned(owner, box): the sandbox when it is this user's, else a 404
// (inventory.js). lastUse: sandbox name -> when it was last used. clock(): the time now.
// Returns { putFiles, outFiles, readFile }.
module.exports = function createFiles({ exec, owned, lastUse, clock }) {
  const safeName = n => String(n || 'file').split(/[\\/]/).pop().replace(/[^\w.\- ()]+/g, '_').slice(0, 120) || 'file';
  async function putFiles(name, files) {
    for (const f of (files || []).slice(0, 30)) {
      // A large file comes already decoded from the body of the request (body.js); a small one as base64 text.
      const bytes = Buffer.isBuffer(f.b64) ? f.b64 : Buffer.from(String(f.b64 || ''), 'base64'); if (!bytes.length || bytes.length > 25e6) continue;
      await exec(name, ['sh', '-c', 'umask 022; cat > "/workspace/data/$1"', '_', safeName(f.name)], { stdin: bytes });
    }
  }
  async function outFiles(name) {
    const r = await exec(name, ['sh', '-c', 'cd /workspace/out 2>/dev/null && find . -maxdepth 3 -type f -size -50M -printf "%s\\t%P\\n" | head -50'], { limit: 64 * 1024 });
    return r.stdout.toString().split('\n').filter(Boolean).map(l => { const [s, ...p] = l.split('\t'); return { path: p.join('\t'), size: +s }; });
  }
  // One file from /workspace/out of a sandbox of this user. It goes to the one who asked piece by piece, as it is
  // read: the runner never holds a whole file, so a few downloads at once cannot use up its memory.
  // download(size): starts the answer for a file of that size and gives the stream for its bytes (http.js).
  async function readFile({ owner, box, path: p0 }, download) {
    const info = await owned(owner, box);
    const p = String(p0 || '').replace(/^\/+/, '');
    if (!p || p.split('/').some(x => x === '..' || x === '')) throw fail(400, 'bad path');
    if (!info.State.Running) throw fail(404, 'This sandbox is not running, so its files cannot be fetched. A command in its chat starts it again.');
    const file = '/workspace/out/' + p;
    const st = await exec(box, ['sh', '-c', '[ -f "$1" ] && exec stat -L -c %s -- "$1"', '_', file], { limit: 256 });
    const size = +st.stdout.toString().trim();
    if (st.exit !== 0 || !Number.isSafeInteger(size)) throw fail(404, 'not found');
    if (size > MAX_FILE) throw fail(413, `This file is ${Math.ceil(size / 1048576)} MB, more than the 50 MB that can be fetched from the sandbox. Make it smaller in the sandbox, or split it into parts.`);
    const out = download(size);
    // From here on the answer has begun: a file that changed on the way is broken off, so that nobody gets a file
    // that is not what was in the sandbox.
    const r = await exec(box, ['head', '-c', String(size), '--', file], { stdout: out, limit: 4096, timeoutMs: 300000 });
    if (r.exit !== 0 || r.late || r.sent !== size) return out.destroy();
    out.end();
    lastUse.set(box, clock());
  }
  return { putFiles, outFiles, readFile };
};
