'use strict';
// The user's files on their way into and out of a sandbox: what is sent along with a command lands in
// /workspace/data, what a command leaves in /workspace/out is listed in its answer and can be fetched one by one.
const { fail } = require('./util');

// exec: runs a program in a sandbox (exec.js). owned(owner, box): the sandbox when it is this user's, else a 404
// (inventory.js). lastUse: sandbox name -> when it was last used. clock(): the time now.
// Returns { putFiles, outFiles, readFile }.
module.exports = function createFiles({ exec, owned, lastUse, clock }) {
  const safeName = n => String(n || 'file').split(/[\\/]/).pop().replace(/[^\w.\- ()]+/g, '_').slice(0, 120) || 'file';
  async function putFiles(name, files) {
    for (const f of (files || []).slice(0, 30)) {
      const bytes = Buffer.from(String(f.b64 || ''), 'base64'); if (!bytes.length || bytes.length > 25e6) continue;
      await exec(name, ['sh', '-c', 'umask 022; cat > "/workspace/data/$1"', '_', safeName(f.name)], { stdin: bytes });
    }
  }
  async function outFiles(name) {
    const r = await exec(name, ['sh', '-c', 'cd /workspace/out 2>/dev/null && find . -maxdepth 3 -type f -size -50M -printf "%s\\t%P\\n" | head -50'], { limit: 64 * 1024 });
    return r.stdout.toString().split('\n').filter(Boolean).map(l => { const [s, ...p] = l.split('\t'); return { path: p.join('\t'), size: +s }; });
  }
  // One file from /workspace/out of a sandbox of this user, as bytes.
  async function readFile({ owner, box, path: p0 }) {
    await owned(owner, box);
    const p = String(p0 || '').replace(/^\/+/, '');
    if (!p || p.split('/').some(x => x === '..' || x === '')) throw fail(400, 'bad path');
    const r = await exec(box, ['cat', '--', '/workspace/out/' + p], { limit: 50 * 1024 * 1024 });
    if (r.exit !== 0) throw fail(404, 'not found');
    lastUse.set(box, clock());
    return r.stdout;
  }
  return { putFiles, outFiles, readFile };
};
