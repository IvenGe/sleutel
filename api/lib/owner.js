'use strict';
// The owner of the site (OWNER_EMAIL): who uses the server, with what each spent on the site's Claude key this month
// (GET /owner/people), and a check of the server (GET /owner/health). Anyone else gets 403 and nothing more.
const fs = require('fs');
const path = require('path');
const { addressOf } = require('./auth');

const GiB = 1024 ** 3;
const SIZES_KEPT = 10 * 60e3;        // a count of the sizes is good for ten minutes: a walk of a large data folder takes a while
const SIZES_WAIT = 2000;             // how long an answer waits for a count that runs (a small folder is counted by then)
const RUNNER_MS = 5000;              // how long a round of the runner's status waits for it in all
const AT_ONCE = 4;                   // accounts asked of the runner at a time
const FORBIDDEN = { error: 'owner only' };
const IMAGE = /^[a-z0-9][a-z0-9_-]{0,30}$/;                 // the key of a runner's image (runner/lib/images.js)
const FOLDER = /^[0-9a-f]{32}$/;                            // an account folder: the start of the sha256 of its address (accounts.js)
const REASONS = new Set(['connect', 'silent', 'unreachable']);      // why the road to Claude got no answer (claude-route.js)
const monthOf = t => new Date(t).toISOString().slice(0, 7);
const dollars = micro => Math.round(micro / 100) / 1e4;      // micro-dollars as dollars with four decimals
const text = (v, max = 40) => (typeof v === 'string' ? v.slice(0, max) : null);
const sleep = ms => new Promise(r => { const t = setTimeout(r, ms); if (t.unref) t.unref(); });

// The check of the owner: the address a sign-in gives (auth.js addressOf: in lower case, never trimmed) is OWNER_EMAIL as
// config.js reads it (trimmed, in lower case). The caller's address is not trimmed here: an account folder is the hash of
// exactly the address of the sign-in, so one with a space around it is another account, and never the owner. A look-alike
// (a Cyrillic letter, a plus part, a trailing dot) is another address; one with a character that lower case or NFKC would
// make a plain letter (U+212A KELVIN SIGN for K, a fullwidth letter) is nobody's, as is an owner given with one. Without
// an owner nobody is one.
function ownerCheck(ownerEmail) {
  const owner = typeof ownerEmail === 'string' && ownerEmail && addressOf(ownerEmail) !== null ? ownerEmail : null;
  return email => !!owner && addressOf(email) === owner;
}

// ownerEmail: config.ownerEmail. dirs(): the account folders (accounts.js), with metaOf(dir) (meta.json) and emailOf(dir)
// (its address, '' without one). ledger: what each spent on the site's key (ledger.js month). limitOf(email): their limit
// a month in micro-dollars, null for none (createLimits); siteKey: whether SITE_ANTHROPIC_KEY is set, siteLimit:
// SITE_ANTHROPIC_LIMIT in micro-dollars or null; limitsInfo(): how the file of limits stands. runnerStatus(owner): the
// runner's /status of the owner of a folder (its name), or null; none without RUNNER_URL. dataDir: DATA_DIR, walked with
// fsp (fs.promises) for the sizes and asked statfs(dir) for its disk; minFree: what the file store keeps free (FILES_MIN_FREE_MB).
// started: when this API process started; clientVersion: clients/VERSION. backupState(): the nightly copy as lib/backup.js
// state() says it ({ set: false } without one; no path in it). now: the clock; after(ms): a promise kept ms later; log:
// never told an address, a path or a key.
function createOwner({ ownerEmail, dirs, emailOf, metaOf, ledger, limitOf, siteKey = false, siteLimit = null, limitsInfo = () => null, runnerStatus = null,
  dataDir, statfs, minFree = 0, started, clientVersion = 'none', backupState = () => ({ set: false }), now, log = () => {}, fsp = fs.promises, after = sleep }) {
  const isOwner = ownerCheck(ownerEmail);
  // The account folders: what else is in users/ (a file, a folder made by hand) is nobody, and the runner refuses its name.
  const accountDirs = () => dirs().filter(d => FOLDER.test(path.basename(d)));

  // What the road to Claude heard last (claude-route.js seen): the moment of the last answer it passed on whole, and the
  // last error of Anthropic or of the way there, as a status or a reason. Never a body, a header or the key.
  const road = { lastOk: null, lastError: null };
  function seen(e) {
    if (!e || typeof e !== 'object') return;
    const at = Number.isFinite(e.at) ? e.at : now();
    if (e.ok === true) road.lastOk = at;
    else if (Number.isInteger(e.status) && e.status >= 400 && e.status <= 599) road.lastError = { at, status: e.status };
    else if (REASONS.has(e.reason)) road.lastError = { at, reason: e.reason };
  }

  // The sizes: one walk of the data folder at a time, kept SIZES_KEPT, started by an owner's request. Links are not
  // followed and only regular files count; what goes while it walks is passed over. A failure is logged by its code only:
  // a path under users/ names an account, a chat and a file.
  let sizes = null, walking = null;      // sizes: { at, total, of: Map folder name -> bytes } of the last walk that ended
  async function walk() {
    const at = now(), of = new Map(), usersDir = path.join(dataDir, 'users');
    let total = 0, failed = '';
    async function visit(dir, account) {
      let entries;
      try { entries = await fsp.readdir(dir, { withFileTypes: true }); }
      catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') failed = failed || e.code || e.name; return; }
      for (const d of entries) {
        if (d.isSymbolicLink()) continue;
        const p = path.join(dir, d.name);
        if (d.isDirectory()) {
          const own = account === undefined && dir === usersDir ? d.name : account;
          if (own !== undefined && !of.has(own)) of.set(own, 0);
          await visit(p, own);
        } else if (d.isFile()) {
          let st;
          try { st = await fsp.lstat(p); } catch (e) { if (e.code !== 'ENOENT') failed = failed || e.code || e.name; continue; }
          if (!st.isFile()) continue;
          total += st.size;
          if (account !== undefined) of.set(account, of.get(account) + st.size);
        }
      }
    }
    await visit(path.join(dataDir));
    if (failed) log(`the sizes of the data folder were counted without what could not be read (${failed})`);
    return { at, total, of };
  }
  const stale = () => !sizes || now() - sizes.at >= SIZES_KEPT || now() < sizes.at;      // a clock set back counts again
  // Starts a count when the last one is too old, and waits a moment for one that runs.
  async function counted() {
    if (!walking && stale()) {
      walking = walk().then(s => { sizes = s; }, e => log(`the sizes of the data folder could not be counted (${(e && (e.code || e.name)) || 'error'})`))
        .finally(() => { walking = null; });
    }
    if (walking) await Promise.race([walking, after(SIZES_WAIT)]);
  }

  // The runner's status of every account, AT_ONCE at a time and in RUNNER_MS for the whole round: once that is over no
  // account more is asked, and those not answered stay null. One round at a time, which both routes share.
  let round = null;
  function runnerRound(names) {
    if (round) return round;
    round = (async () => {
      const counts = new Map(names.map(n => [n, null])), images = new Set();
      if (!runnerStatus) return { set: false, reachable: false, images: [], running: null, counts };
      let over = false, missed = 0, refused = 0, sum = 0;
      const late = after(RUNNER_MS).then(() => { over = true; return null; }), queue = [...names];
      const ask = async name => {
        let s;
        try { s = await Promise.race([Promise.resolve().then(() => runnerStatus(name)), late]); } catch { s = null; }
        if (!s || typeof s !== 'object' || !Array.isArray(s.sandboxes)) return null;
        for (const im of Array.isArray(s.images) ? s.images : []) if (im && typeof im.key === 'string' && IMAGE.test(im.key)) images.add(im.key);
        return s.sandboxes.filter(b => b && b.state === 'running').length;
      };
      const worker = async () => {
        for (let name; (name = queue.shift()) !== undefined;) {
          const n = over ? null : await ask(name);
          counts.set(name, n);
          if (n === null) { missed++; if (!over) refused++; } else sum += n;
        }
      };
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, names.length) }, worker));
      // The runner answers when any status came and none was refused before the five seconds were over: with many
      // accounts or a slow Docker not every one fits in the round, but a status refused at once (an error for that account,
      // a runner that went away halfway) is no slowness. What runs is summed only when every account was counted.
      const reachable = names.length > missed && refused === 0;
      return { set: true, reachable, images: [...images].sort(), running: reachable && missed === 0 ? sum : null, counts };
    })().finally(() => { round = null; });
    return round;
  }

  // One row per account folder: only these fields, never keys, settings, chats, files or what ran in a sandbox.
  function rowOf(dir, boxes, at) {
    const meta = metaOf(dir) || {}, name = path.basename(dir);
    let spent = null, requests = null;
    try { const m = ledger.month(dir, at); spent = dollars(m.cost); requests = m.n; } catch {}      // the ledger cannot be read just now
    let limit = null;
    if (siteKey) { try { const l = limitOf(emailOf(dir)); limit = typeof l === 'number' && Number.isFinite(l) ? dollars(l) : null; } catch {} }
    return { email: text(meta.email, 320), createdAt: text(meta.createdAt), seenAt: text(meta.seenAt), spent, limit, requests,
      bytes: sizes ? sizes.of.get(name) || 0 : null, sandboxes: boxes.counts.get(name) ?? null };
  }
  const bySpend = (a, b) => (b.spent ?? -1) - (a.spent ?? -1) || (a.email === null) - (b.email === null) || String(a.email || '').localeCompare(String(b.email || ''));
  async function people() {
    const at = now(), list = accountDirs();
    const [, boxes] = await Promise.all([counted(), runnerRound(list.map(d => path.basename(d)))]);
    return { month: monthOf(at), people: list.map(dir => rowOf(dir, boxes, at)).sort(bySpend) };
  }

  // The disk of the data folder: free and total bytes, and low when what is free is under what the file store keeps
  // free and a gigabyte more (a copy of the data stops there too). A disk that cannot be asked is said by its code.
  async function disk() {
    try {
      const s = await statfs(dataDir), free = Number(s.bavail) * Number(s.bsize), total = Number(s.blocks) * Number(s.bsize);
      if (!Number.isFinite(free) || !Number.isFinite(total)) throw Object.assign(new Error('no numbers'), { code: 'EINVAL' });
      return { free, total, low: free < minFree + GiB };
    } catch (e) { log(`the free space of the data disk could not be read (${(e && (e.code || e.name)) || 'error'})`); return { free: null, total: null, low: null }; }
  }
  function limitsFile() {
    let i = null; try { i = limitsInfo(); } catch {}
    return i && typeof i === 'object' ? { set: !!i.set, readable: i.readable !== false, lines: i.lines | 0, bad: i.bad | 0, badLines: Array.isArray(i.badLines) ? i.badLines.filter(Number.isInteger).slice(0, 20) : [] }
      : { set: false, readable: true, lines: 0, bad: 0, badLines: [] };
  }
  async function health() {
    const list = accountDirs();
    const [d, run] = await Promise.all([disk(), runnerRound(list.map(x => path.basename(x))), counted()]);
    let backup; try { backup = backupState(); } catch { backup = { set: false }; }
    return {
      at: now(),
      claude: { key: !!siteKey, limit: siteLimit == null ? null : dollars(siteLimit), limitsFile: limitsFile(), lastOk: road.lastOk, lastError: road.lastError ? { ...road.lastError } : null },
      runner: { set: run.set, reachable: run.reachable, images: run.images, running: run.running },
      disk: d,
      data: { bytes: sizes ? sizes.total : null, counted: !!sizes },
      backup: backup && typeof backup === 'object' ? backup : { set: false },
      versions: { started, client: clientVersion },
    };
  }

  // The owner is checked before anything else is done: a refused request counts nothing and asks the runner nothing.
  const only = fn => async ({ email, reply }) => (isOwner(email) ? reply(200, await fn()) : reply(403, FORBIDDEN));
  const routes = [
    ['GET', '/owner/people', only(people)],
    ['GET', '/owner/health', only(health)],
  ];
  return { isOwner, seen, routes };
}

module.exports = { createOwner, ownerCheck };
