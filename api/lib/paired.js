'use strict';
// Paired devices (DESIGN device-control §3): computers and phones that run the Sleutel client and are paired with an
// account, so that a chat can ask to use them. The device decides what happens on it; this part only relays.
// Here: the records of the devices (per account <dir>/paired.json; which account a device belongs to, and the devices
// unpaired in the last 30 days, <data>/paired/index.json; how many devices are paired, <data>/paired/count, which the
// server's updater reads), pairing codes and pairings that wait for the page, the relay between the page and a device
// (jobs, long polls, the page's waits, nonces and run ids: in memory only), the routes of both sides, and the hourly
// sweep. The protocol is clients/protocol/PROTOCOL.md. Not here: what a line of the activity log holds (audit.js
// ENTRIES.paired), what a device allows (the client), the page.
const path = require('path');
const crypto = require('crypto');
const { isId } = require('./ids');

const MIN = 60e3, DAY = 86400e3;
const CODE_MS = 10 * MIN, PENDING_MS = 10 * MIN, DROPPED_MS = 10 * MIN;      // a code; a pairing that waits for the page; what a device is told after
const PICKUP_MS = 2 * MIN, LOST_MS = 10 * MIN, ONLINE_MS = 70e3;             // a job not taken; a job taken but never answered; online
const POLL_MS = 50e3, ACT_MS = 2e3, WAIT_MS = 25e3;                          // the waits, all below Cloudflare's 100 s
const SKEW_MS = 120e3, NONCE_MS = 5 * MIN, NONCES_MAX = 10000, RUNS_MS = 10 * MIN;
const REVOKED_MS = 30 * DAY, UNSEEN_MS = 180 * DAY, DONE_MS = 5 * MIN, SEEN_WRITE_MS = 3600e3, HANDED_MS = MIN;   // a result kept; its pictures and texts once the page took it
const QUEUE_MAX = 20, DEVICES_MAX = 50, RESENDS = 3, STOPS_MAX = 100, STOP_MS = ACT_MS + 60e3;   // a Stop kept for an act still on its way
const PAIR_BODY_MAX = 16384, ADDRESSES_MAX = 10000;      // a pairing is about 600 bytes; the per-address helps keep no more callers than this
const JOB = /^j-[0-9abcdefghjkmnpqrstvwxyz]{12}$/, REF = /^[0-9a-f]{24}$/;
const ABC = '0123456789abcdefghjkmnpqrstvwxyz';                              // Crockford's base32, lower case
const DEVICE = /^pd-[0-9abcdefghjkmnpqrstvwxyz]{16}$/, HEX32 = /^[0-9a-f]{32}$/, FOLDER = /^[0-9a-f]{32}$/, VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
const OSES = ['linux', 'windows', 'macos', 'android'], KINDS = ['commands', 'input', 'files', 'screen'], SCOPES = ['off', 'ask', 'allow'];
const TAINTS = ['sandbox', 'device', 'web', 'files'], ASKS = ['never', 'risky', 'always'], DOS = ['run', 'screenshot', 'batch', 'files'];
const STATUSES = ['done', 'denied', 'timeout', 'refused', 'failed', 'stopped'], DECISIONS = ['once', 'chat', 'standing'];
const REASONS = ['off', 'paused', 'cloned', 'locked', 'secure-desktop', 'elevated', 'blanked', 'own', 'terminal', 'not-in-apps', 'changed', 'takeover', 'batch-time',
  'server-lost', 'refused-by-os', 'no-termux', 'no-accessibility', 'restarted', 'expired', 'seen-before', 'bad-job', 'too-many-keys', 'no-screen', 'no-input',
  // Files (PROTOCOL.md, Files): why a file was not read, written or listed.
  'not-in-folders', 'bad-path', 'never-written', 'not-a-file', 'not-a-folder', 'not-found', 'too-large', 'too-many-files'];
// What a files answer may hold: 20 files a job, 500 entries a listing, 2 MB of text a read, a file of 2 MB as base64.
const FILES_MAX = 20, ENTRIES_MAX = 500, FILE_TEXT_MAX = 2 * 1024 * 1024, FILE_DATA_MAX = Math.ceil(FILE_TEXT_MAX / 3) * 4, FOLDERS_MAX = 20;
const FILE_OPS = ['list', 'read', 'write'];
const CLIENT_ROUTES = ['pair', 'poll', 'state', 'result', 'rotate', 'bye'];

// ---- the texts a device signs, and the codes (clients/protocol/PROTOCOL.md; vectors/canonical.json) ----

const canonical = {
  request: ({ origin, device, method, path: p, time, nonce, run, bodySha256 }) => ['SLEUTEL-CLIENT-2', origin, device, method, p, String(time), nonce, run, bodySha256].join('\n'),
  pair: ({ origin, code, key }) => ['SLEUTEL-PAIR-2', origin, code, key].join('\n'),
  rotate: ({ origin, device, key }) => ['SLEUTEL-ROTATE-2', origin, device, key].join('\n'),
};
const sha256hex = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
// n characters of Crockford's base32 from random bytes (5 bits each).
function base32(bytes, n) {
  let out = '', bits = 0, value = 0;
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xffff; bits += 8;
    while (bits >= 5 && out.length < n) { out += ABC[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return out;
}
// A pairing code as typed: any case, with or without its dash or spaces, O for 0 and I or L for 1 (Crockford). '' when it
// is no code.
function normalCode(typed) {
  const c = String(typed ?? '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(c) ? c : '';
}
const shownCode = code => code.slice(0, 4) + '-' + code.slice(4);
// The check code both sides show: the first 8 bytes of sha256 of the key (its SPKI bytes), as a number, modulo 1,000,000.
const checkCode = key => String(crypto.createHash('sha256').update(Buffer.from(key, 'base64')).digest().readBigUInt64BE(0) % 1000000n).padStart(6, '0');
// The public key of a device: an ECDSA P-256 key as SPKI, in base64 written the one way it can be (so that a record
// holds it once). Nothing when it is anything else.
function keyOf(text) {
  if (typeof text !== 'string' || text.length > 200 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null;
  const der = Buffer.from(text, 'base64');
  if (der.toString('base64') !== text) return null;
  try {
    const k = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    return k.asymmetricKeyType === 'ec' && k.asymmetricKeyDetails && k.asymmetricKeyDetails.namedCurve === 'prime256v1' ? k : null;
  } catch { return null; }
}
// Is sig (base64url of a DER ECDSA-SHA256 signature) the signature of key over text?
function verify(key, text, sig) {
  if (!key || typeof sig !== 'string' || !/^[A-Za-z0-9_-]{8,200}$/.test(sig)) return false;
  try { return crypto.verify('sha256', Buffer.from(text, 'utf8'), { key, dsaEncoding: 'der' }, Buffer.from(sig, 'base64url')); } catch { return false; }
}
const verifyText = (key, text, sig) => verify(keyOf(key), text, sig);

// ---- what comes in, made safe to keep and to show ----

// Text without control and direction characters, on one line, cut to max. spaces: false keeps the spaces as they came.
function clean(v, max, { spaces = true } = {}) {
  if (typeof v !== 'string') return '';
  let s = v.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '');
  s = spaces ? s.replace(/\s+/g, ' ') : s.replace(/[\t\n\r]/g, ' ');
  return s.trim().slice(0, max);
}
// A folder as a device reports it, with the home folder as ~ or %USERPROFILE%, never with the person's name in it.
function homeless(p) {
  return clean(p, 300, { spaces: false })
    .replace(/^\/(?:home|Users|var\/home)\/[^/]+(?=\/|$)/, '~').replace(/^\/root(?=\/|$)/, '~').replace(/^\/data\/data\/com\.termux\/files\/home(?=\/|$)/, '~')
    .replace(/^[A-Za-z]:[\\/](?:Users|Documents and Settings)[\\/][^\\/]+(?=[\\/]|$)/i, '%USERPROFILE%');
}
// What a device says about itself (shown, never trusted): its terms, standing grants, pause, lock, screen, shell, folder.
function reportOf(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  const terms = {}, standing = {};
  for (const k of KINDS) {
    if (r.terms && typeof r.terms === 'object' && SCOPES.includes(r.terms[k])) terms[k] = r.terms[k];
    if (r.standing && typeof r.standing === 'object' && Number.isSafeInteger(r.standing[k]) && r.standing[k] > 0) standing[k] = r.standing[k];
  }
  const out = { terms };
  if (Object.keys(standing).length) out.standing = standing;
  out.paused = r.paused === true; out.locked = r.locked === true;
  if (Array.isArray(r.screen) && r.screen.length === 2 && r.screen.every(n => Number.isInteger(n) && n > 0 && n <= 32768)) out.screen = [r.screen[0], r.screen[1]];
  const shell = clean(r.shell, 40), workdir = homeless(r.workdir);
  if (shell) out.shell = shell;
  if (workdir) out.workdir = workdir;
  if (Array.isArray(r.can)) out.can = KINDS.filter(k => r.can.includes(k));
  // The folders of Files by the names the device gave them: the page names them to the AI. A device never sends their
  // paths, and whatever else it sends is kept to a name on one line.
  if (Array.isArray(r.folders)) {
    const names = r.folders.map(f => clean(f, 100)).filter(Boolean).slice(0, FOLDERS_MAX);
    if (names.length) out.folders = names;
  }
  return out;
}
const whole = (v, lo, hi) => (Number.isSafeInteger(v) && v >= lo && v <= hi ? v : undefined);
function imageOf(i) {
  if (!i || typeof i !== 'object' || !['image/jpeg', 'image/png'].includes(i.type) || typeof i.data !== 'string' || i.data.length > 6e6 || !/^[A-Za-z0-9+/]*={0,2}$/.test(i.data)) return undefined;
  const w = whole(i.w, 1, 32768), h = whole(i.h, 1, 32768);
  return w && h ? { type: i.type, data: i.data, w, h } : undefined;
}
function outputOf(o) {
  if (!o || typeof o !== 'object') return undefined;
  const out = { text: typeof o.text === 'string' ? o.text.slice(0, 100000) : '' };
  const exit = whole(o.exit, -1e9, 1e9), ms = whole(o.ms, 0, 1e9), hidden = whole(o.hidden, 0, 1e6), left = whole(o.left, 0, 1e6);
  if (exit !== undefined) out.exit = exit;
  if (ms !== undefined) out.ms = ms;
  for (const k of ['timedOut', 'clipped', 'binary']) if (typeof o[k] === 'boolean') out[k] = o[k];
  if (hidden !== undefined) out.hidden = hidden;
  if (left !== undefined) out.left = left;
  return out;
}
// One file of a files answer (PROTOCOL.md, Files), with only its own fields, each within its size. A path stays as the
// device gave it within its folder: the page shows it to the person and names it to the AI.
function fileOf(f) {
  if (!f || typeof f !== 'object' || Array.isArray(f)) f = {};
  const out = { status: STATUSES.includes(f.status) ? f.status : 'failed' };
  if (REASONS.includes(f.reason)) out.reason = f.reason;
  const words = clean(f.words, 300);
  if (words) out.words = words;
  out.op = FILE_OPS.includes(f.op) ? f.op : '';
  out.folder = clean(f.folder, 100);
  out.path = clean(f.path, 4096, { spaces: false });
  if (Array.isArray(f.entries)) {
    out.entries = f.entries.slice(0, ENTRIES_MAX).filter(e => e && (e.kind === 'file' || e.kind === 'folder') && clean(e.name, 255, { spaces: false }))
      .map(e => ({ name: clean(e.name, 255, { spaces: false }), kind: e.kind, size: whole(e.size, 0, Number.MAX_SAFE_INTEGER) ?? 0, modified: whole(e.modified, 0, Number.MAX_SAFE_INTEGER) ?? 0 }));
  }
  for (const k of ['more', 'skipped', 'hidden']) { const n = whole(f[k], 0, 1e9); if (n !== undefined) out[k] = n; }
  for (const k of ['size', 'modified', 'left']) { const n = whole(f[k], 0, Number.MAX_SAFE_INTEGER); if (n !== undefined) out[k] = n; }
  if (typeof f.text === 'string') out.text = f.text.slice(0, FILE_TEXT_MAX);
  if (typeof f.data === 'string' && f.data.length <= FILE_DATA_MAX && /^[A-Za-z0-9+/]*={0,2}$/.test(f.data)) out.data = f.data;
  for (const k of ['binary', 'replaced']) if (typeof f[k] === 'boolean') out[k] = f[k];
  return out;
}
// The result of a job as the device posts it, with only what the page may get, each within its size.
function resultFrom(b) {
  const r = { status: STATUSES.includes(b.status) ? b.status : 'failed', decision: DECISIONS.includes(b.decision) ? b.decision : null };
  if (REASONS.includes(b.reason)) r.reason = b.reason;
  const words = clean(b.words, 300);
  if (words) r.words = words;
  const output = outputOf(b.output), image = imageOf(b.image);
  if (output) r.output = output;
  if (image) r.image = image;
  if (Array.isArray(b.steps)) {
    r.steps = b.steps.slice(0, 100).map(s => {
      const step = { status: s && STATUSES.includes(s.status) ? s.status : 'failed' };
      if (s && REASONS.includes(s.reason)) step.reason = s.reason;
      if (s && typeof s.text === 'string') step.text = s.text.slice(0, 100000);
      const w = s && clean(s.words, 300); // why a step failed, as the device says it (PROTOCOL.md, A batch)
      if (w) step.words = w;
      const img = s && imageOf(s.image);
      if (img) step.image = img;
      return step;
    });
  }
  if (Array.isArray(b.files)) r.files = b.files.slice(0, FILES_MAX).map(fileOf);
  return r;
}
// A result as it is kept once the page took it and a minute went by (HANDED_MS, handOver): a picture keeps its type and
// size and says it is gone, and so does a file whose text or bytes it held; the rest stays as it was, for DONE_MS. A page
// that asks for the result after that (its answer came too late) tells the model the picture or the text is gone.
const goneImage = i => ({ type: i.type, w: i.w, h: i.h, gone: true });
function slimResult(r) {
  if (!r || typeof r !== 'object') return r;
  const out = { ...r };
  if (r.image) out.image = goneImage(r.image);
  if (Array.isArray(r.steps)) out.steps = r.steps.map(s => (s && s.image ? { ...s, image: goneImage(s.image) } : s));
  if (Array.isArray(r.files)) out.files = r.files.map(f => { if (!f || (f.text === undefined && f.data === undefined)) return f; const { text, data, ...rest } = f; return { ...rest, gone: true }; });
  return out;
}
// The server's own word for a stop it made (Pause all), with the steps a batch had done by then: the one it stopped at
// says why. The page then tells the model what was done on the screen, not that nothing was.
function whyWith(why, r) {
  if (!r.steps) return why;
  return { ...why, steps: r.steps.map((s, i, all) => (i === all.length - 1 && s.status === 'stopped' ? { status: why.status, reason: why.reason } : s)) };
}
// One file of a files act as PROTOCOL.md (Files) writes it, with only its own fields, or null when it is none: an op of
// the three, a folder by its name and a path within it (the device decides both), a write with text or with an attached
// file (its bytes in standard base64), never both. A read for: download is made only by the download route (download):
// it brings the file unhidden to the person's browser, so no act of the model may ask for one.
const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
function fileItem(f, download = false) {
  if (!f || typeof f !== 'object' || Array.isArray(f) || !FILE_OPS.includes(f.op) || typeof f.folder !== 'string' || !f.folder || f.folder.length > 100
    || typeof f.path !== 'string' || f.path.length > 4096) return null;
  const out = { op: f.op, folder: f.folder, path: f.path }, text = f.text !== undefined, file = f.attachment !== undefined;
  if (f.op === 'write') {
    if (text === file) return null;
    if (text) { if (typeof f.text !== 'string') return null; out.text = f.text; }
    else {
      const a = f.attachment;
      if (!a || typeof a !== 'object' || typeof a.name !== 'string' || !a.name || a.name.length > 255 || typeof a.data !== 'string' || !B64.test(a.data)) return null;
      out.attachment = { name: a.name, data: a.data };
    }
  } else if (text || file) return null;
  if (f.for !== undefined) { if (!download || f.for !== 'download' || f.op !== 'read') return null; out.for = 'download'; }
  return out;
}
// An act of the page for a device, or null when it is none. A command is checked here, and a files act is taken in its
// shapes only (one file, or items: 1 to 20 of them); the other acts within their size (the device checks each step
// itself). The limit of 256 KB stays for every act: a write that needs more is the page's to refuse, never a larger body.
function actOf(job) {
  if (!job || typeof job !== 'object' || Array.isArray(job) || !DOS.includes(job.do)) return null;
  let size; try { size = JSON.stringify(job).length; } catch { return null; }
  if (size > 256 * 1024) return null;
  if (job.do === 'run') {
    if (typeof job.command !== 'string' || !job.command.length || job.command.length > 100000) return null;
    const t = Math.round(Number(job.timeout));
    return { do: 'run', command: job.command, timeout: Number.isFinite(t) && t > 0 ? Math.min(90, t) : 60 };
  }
  if (job.do === 'files') {
    if (job.items === undefined) { const one = fileItem(job); return one && { do: 'files', ...one }; }
    if (!Array.isArray(job.items) || !job.items.length || job.items.length > FILES_MAX) return null;
    const items = job.items.map(f => fileItem(f));
    return items.every(Boolean) ? { do: 'files', items } : null;
  }
  return JSON.parse(JSON.stringify(job));
}
// What a files act keeps once its job ended: the text and the bytes of a write went to the device, and stay nowhere,
// also not in the server's memory for the minutes a finished job is kept.
const slimItem = ({ text, attachment, ...f }) => f;
const slimAct = a => (a.do !== 'files' ? a : a.items ? { do: 'files', items: a.items.map(slimItem) } : slimItem(a));
// A download (the download route): a file of one of the device's folders, by a path that stays in it. The device decides
// each one as a read for the person's browser, and sends a text file only from Sleutel out, where the AI puts what the
// person should get; a file that is no text (which a read of the AI names, and lists under the reply) from anywhere.
const inFolder = p => { const parts = p.split(/[\\/]/).filter(x => x && x !== '.'); return parts.length > 0 && !parts.includes('..') && !/^([\\/]|[A-Za-z]:|~([\\/]|$))/.test(p); };
// The type a downloaded file is sent with, by its name: text and pictures as what they are, everything else as bytes,
// so that the browser never reads a page of the device as one of this server's.
const TYPES = { txt: 'text/plain; charset=utf-8', md: 'text/markdown; charset=utf-8', csv: 'text/csv; charset=utf-8', log: 'text/plain; charset=utf-8', json: 'application/json',
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
const typeOf = name => { const m = /\.([A-Za-z0-9]{1,8})$/.exec(name); return (m && Object.hasOwn(TYPES, m[1].toLowerCase()) && TYPES[m[1].toLowerCase()]) || 'application/octet-stream'; };
// The name in Content-Disposition: quoted in plain ASCII (what is not, and quotes, as _), and whole in UTF-8.
const dispositionOf = name => `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`;
const sizeText = n => (n < 1000 ? (n === 1 ? '1 byte' : `${n} bytes`) : Math.round(n / 1000) < 1000 ? `${Math.round(n / 1000)} KB` : `${(Math.floor(n / 1e5 + 0.5) / 10).toFixed(1)} MB`);      // vectors/files.json sizes, a half up as the clients round it

// ---- where the request came from ----

// The addresses a request can have been sent to: what its Host says, by https and by http (a server on your own computer).
function originsOf(req) {
  const host = String((req && req.headers && req.headers.host) || '').trim().toLowerCase();
  if (!/^(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::\d{1,5})?$/.test(host)) return [];
  const bare = port => (host.endsWith(':' + port) ? host.slice(0, -(port.length + 1)) : host);
  return ['https://' + bare('443'), 'http://' + bare('80')];
}
// The address the page was opened at, for the pairing link: https behind Cloudflare (X-Forwarded-Proto), else http.
function pageOrigin(req) {
  const [https, http] = originsOf(req);
  if (!https) return null;
  const proto = String((req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim().toLowerCase();
  return proto === 'https' ? https : http;
}

// dataDir: the API's data folder (users/ holds the accounts). files: lib/files.js. mayEnter(email): may this address still
// come in (auth.js)? record(dir, 'paired', fields): a line in the account's activity log (audit.js). now(), random(n) (n
// random bytes), later(fn, ms) / cancelLater(id): the clock, chance and timers. limits: createLimiter functions (codes,
// acts, actsOfAccount, pairTries, pairTriesFrom, bad, badFrom; server.js). clientVersion: clients/VERSION of the checkout.
function createPaired({ dataDir, files, mayEnter, record = () => {}, now, random, later, cancelLater, log = () => {}, limits, clientVersion = 'none' }) {
  const usersDir = path.join(dataDir, 'users'), idxFile = path.join(dataDir, 'paired', 'index.json'), countFile = path.join(dataDir, 'paired', 'count');
  const recFile = dir => path.join(dir, 'paired.json');

  // ---- on disk ----

  // The devices of an account. One that cannot be read throws (files.readJsonIfThere): an account's keys are never
  // taken for none and written over.
  function readRec(dir) {
    const r = files.readJsonIfThere(recFile(dir)), ok = !!r && typeof r === 'object' && !Array.isArray(r);
    return { devices: ok && Array.isArray(r.devices) ? r.devices.filter(d => d && typeof d === 'object' && DEVICE.test(d.id)) : [], pausedAll: !!(ok && r.pausedAll) };
  }
  const writeRec = (dir, rec) => files.writeJsonDurable(recFile(dir), rec);
  function readIndex() {
    const x = files.readJsonIfThere(idxFile);
    return x && typeof x === 'object' && !Array.isArray(x) ? x : {};
  }
  const pairedIn = x => Object.keys(x).filter(id => x[id] && typeof x[id] === 'object' && !x[id].revoked).length;
  function readCount() {
    let t; try { t = files.readText(countFile); } catch { return null; }
    const m = /^(\d+)\s*$/.exec(t === null || t === undefined ? '' : String(t));
    return m ? Number(m[1]) : null;
  }
  const writeCount = n => { if (readCount() !== n) files.writeTextDurable(countFile, n + '\n'); };
  // The index, and the count beside it for the server's updater (update.sh): raised before a device is in the index, so
  // the updater never misses one that can be used; lowered only once it is gone. A count too high only holds updates.
  function saveIndex(next, before) {
    const n = pairedIn(next), was = pairedIn(before);
    if (n > was) writeCount(n);
    files.writeJsonDurable(idxFile, next);
    if (n <= was) writeCount(n);
  }
  const emailOf = dir => { const m = files.readJson(path.join(dir, 'meta.json'), null); return m && typeof m.email === 'string' ? m.email : ''; };
  const note = (dir, fields) => record(dir, 'paired', fields);
  const event = (dir, dev, name, what, more) => note(dir, { dev, name, event: what, more });

  // ---- in memory ----

  const codes = new Map();          // code → { dir, expires, used }
  const pending = new Map();        // device id → a pairing that waits for the page
  const byCode = new Map();         // code → the id of its pairing
  const dropped = new Map();        // device id → { why, until }: a pairing that was cancelled or expired
  const hubs = new Map();           // device id → its jobs, polls, nonces and runs
  const jobs = new Map();           // job id → job
  const stops = new Map();          // account folder → Map(reference of an act → until when): Stops that came before their act
  let blockedAll = 0; const blockedFrom = new Map();      // too many bad signatures: until when (the whole server, an address)
  // A request signed before this part started may have been taken by the process before it: the nonces it saw are gone.
  const started = now();

  function hubOf(id) {
    let h = hubs.get(id);
    if (!h) hubs.set(id, h = { id, queue: [], polls: new Map(), nonces: new Map(), runs: [], current: null, heard: 0, lastPoll: 0, restarted: null, watch: null });
    return h;
  }
  const jobsOf = h => h.queue.map(id => jobs.get(id)).filter(Boolean);
  const online = h => !!h && (h.polls.size > 0 || now() - h.lastPoll < ONLINE_MS);
  const seenOf = (d, h) => Math.max(d.seen || 0, h ? h.heard : 0) || null;
  const view = (d, h) => ({ id: d.id, name: d.name, kind: d.kind, os: d.os, osText: d.osText, client: d.client, state: d.state, online: d.state === 'paired' && online(h),
    seen: seenOf(d, h), created: d.created, keyAt: d.keyAt, report: d.report || null, pageAsks: ASKS.includes(d.pageAsks) ? d.pageAsks : 'never' });
  const nameOf = v => clean(v, 40);
  const newId = () => { for (let k = 0; k < 10; k++) { const id = 'pd-' + base32(random(10), 16); if (!pending.has(id) && !Object.hasOwn(readIndex(), id)) return id; } throw new Error('no new device id'); };

  // ---- jobs ----

  function changed(j) { for (const w of [...j.waiters]) w(); }
  // What a page's request (the answer of /paired/act and of /paired/wait) gets of a job. A result it gets is marked as
  // handed over, once: a minute later its pictures and file texts leave the server's memory (slimResult), while the rest
  // of the job stays for DONE_MS, as a page whose answer was lost asks again within that minute. The bytes of a download
  // (j.file) go only with /paired/fetch.
  function handOver(j) {
    if (j.handed) return;
    j.handed = true;
    later(() => { j.done = slimResult(j.done); }, HANDED_MS);
  }
  const stateOf = j => {
    if (!j.done) return { job: j.id, state: j.state, ...(j.step !== null ? { step: j.step } : {}) };
    handOver(j);
    return { done: j.done };
  };
  // Waits until the job is no longer in this state and step (null: none), or for ms.
  function waitFor(j, state, step, ms) {
    if (j.done || j.state !== state || j.step !== step) return Promise.resolve();
    return new Promise(resolve => {
      const w = () => { cancelLater(timer); j.waiters.delete(w); resolve(); };
      const timer = later(w, ms);
      j.waiters.add(w);
    });
  }
  // The end of a job: its result, for the page's waits; its line in the activity log.
  function finish(j, result) {
    if (j.done) return false;
    j.done = result; j.state = 'done';
    for (const k of Object.keys(j.timers)) cancelLater(j.timers[k]);
    const h = hubs.get(j.dev);
    if (h) h.queue = h.queue.filter(id => id !== j.id);
    changed(j);
    later(() => { jobs.delete(j.id); }, DONE_MS);
    note(j.dir, { dev: j.dev, name: j.name, chat: j.chat.id, private: j.private, act: j.act, result });
    j.act = slimAct(j.act);
    if (h) wake(h);
    return true;
  }
  // Stop a job: one the device never got ends here; one it may have gets a cancel, and ends with what the device says.
  // why: a result of the server's own that says why it was stopped (Pause all): the page gets that, instead of a stop
  // it did not ask for, also once the device answers the cancel with stopped.
  function cancel(j, why = null) {
    if (j.done || j.cancelled) return false;
    if (!j.deliveredTo) return finish(j, why || { status: 'stopped', reason: 'stopped-in-sleutel' });
    j.cancelled = true; j.why = why;
    const h = hubs.get(j.dev);
    if (h) wake(h);
    return true;
  }
  // A Stop of the page names its act by the reference the page sent with it (24 hex characters, never sent on to the
  // device), also before the page knows the job's id. One that names no job of the account came before its act (the
  // page stopped while the act was on its way): it is kept for the act's 2 seconds and a minute, at most 100 per
  // account (the oldest go first), and the act that then comes with it makes no job (stoppedBefore). No timer of its own
  // for each: a Stop after Stop of made-up references would fill the memory with them. One past its time goes at the
  // next Stop of the account, at its act, or at the hourly sweep (stopsPast).
  function stopLater(dir, ref) {
    const t = now();
    let m = stops.get(dir);
    if (!m) stops.set(dir, m = new Map());
    for (const [r, until] of m) if (until <= t) m.delete(r);
    m.delete(ref); m.set(ref, t + STOP_MS);
    while (m.size > STOPS_MAX) m.delete(m.keys().next().value);
  }
  function stopsPast() {
    const t = now();
    for (const [dir, m] of stops) { for (const [r, until] of m) if (until <= t) m.delete(r); if (!m.size) stops.delete(dir); }
  }
  function stoppedBefore(dir, ref) {
    const m = stops.get(dir), until = m ? m.get(ref) : undefined;
    if (until === undefined) return false;
    m.delete(ref); if (!m.size) stops.delete(dir);
    return until > now();
  }
  const cancelsOf = h => jobsOf(h).filter(j => j.cancelled && !j.done && j.deliveredTo).map(j => j.id);
  const payloadOf = j => ({ id: j.id, chat: { id: j.chat.id, title: j.chat.title }, ...(j.private ? { private: true } : {}), from: j.from, to: j.to, tainted: j.tainted,
    created: j.created, expires: j.created + PICKUP_MS, act: j.act });

  // ---- polls ----

  // What a poll of this run would get now, and whether any of it is news to that run (then it is answered at once).
  // A job is sent until the device says it has it (acked); one sent to this run that a later poll did not ack was lost
  // on the way, and goes again, a few times at most.
  function pollAnswer(h, run) {
    const send = [], cancels = [];
    let fresh = false;
    for (const j of jobsOf(h)) {
      if (j.done) continue;
      if (j.cancelled) { if (j.deliveredTo) { cancels.push(j); if (!j.toldCancel.has(run)) fresh = true; } continue; }
      if (!j.picked) { send.push(j); if (j.deliveredTo !== run || j.sends < RESENDS) fresh = true; }
    }
    const restarted = h.restarted && h.restarted.run === run ? h.restarted.job : null;
    return { fresh: fresh || !!restarted, send, cancels, restarted };
  }
  function deliver(h, run, a) {
    for (const j of a.send) { if (j.deliveredTo !== run) j.sends = 0; j.deliveredTo = run; j.sends++; }
    for (const j of a.cancels) j.toldCancel.add(run);
    if (a.restarted) h.restarted = null;
    return { jobs: a.send.map(payloadOf), cancel: a.cancels.map(j => j.id), now: now(), ...(a.restarted ? { restarted: a.restarted } : {}) };
  }
  function endPoll(h, run, w, body) {
    if (h.polls.get(run) !== w) return;
    h.polls.delete(run); cancelLater(w.timer); h.lastPoll = h.heard = now();      // it was there until now
    w.reply(...(body || [200, deliver(h, run, pollAnswer(h, run))]));
  }
  // Something changed for a device: every open poll to which it is news is answered now.
  function wake(h) {
    for (const [run, w] of [...h.polls]) if (pollAnswer(h, run).fresh) endPoll(h, run, w);
  }
  // A device that has jobs out and is not heard from for 70 seconds went away: those jobs end as offline.
  function watch(h) {
    if (h.watch) cancelLater(h.watch);
    h.watch = later(() => {
      h.watch = null;
      const out = jobsOf(h).filter(j => !j.done && j.deliveredTo);
      if (!out.length) return;
      if (h.polls.size) return watch(h);
      for (const j of out) finish(j, { status: 'offline', seen: h.heard || null });
    }, ONLINE_MS);
  }

  // ---- run ids: a restart, or two programs with one key ----

  // A new run after another ends what the old one had taken and not finished, and its first poll hears of it. A run that
  // was seen in the last 10 minutes, then another, then that one again: two programs hold the key ('cloned').
  function meet(h, run, dir, dev) {
    const t = now();
    h.runs = h.runs.filter(r => t - r.last < RUNS_MS);
    const mine = h.runs.find(r => r.run === run);
    if (h.current === run) { if (mine) mine.last = t; else h.runs.push({ run, last: t }); return null; }
    if (mine) return 'cloned';
    const old = h.current;
    h.current = run; h.runs.push({ run, last: t });
    if (!old) return null;
    const cut = jobsOf(h).filter(j => !j.done && j.deliveredTo === old && (j.picked || j.state !== 'queued'));
    for (const j of jobsOf(h)) if (!j.done && j.deliveredTo === old && !cut.includes(j)) { j.deliveredTo = null; j.sends = 0; }      // never taken: the new run gets it
    for (const j of cut) finish(j, { status: 'failed', reason: 'restarted' });
    if (cut.length) { h.restarted = { run, job: cut[0].id }; event(dir, dev.id, dev.name, 'restarted', { jobs: cut.length }); }
    return null;
  }
  function markCloned(dir, id) {
    const rec = readRec(dir), d = rec.devices.find(x => x.id === id);
    if (d && d.state !== 'cloned') { d.state = 'cloned'; writeRec(dir, rec); event(dir, id, d.name, 'cloned'); }
    const h = hubs.get(id);
    if (!h) return;
    for (const j of jobsOf(h)) finish(j, { status: 'refused', reason: 'cloned' });
    for (const [run, w] of [...h.polls]) endPoll(h, run, w, [401, { error: 'cloned' }]);
  }

  // ---- unpairing ----

  // Unpaired from the page, by the device itself (bye) or by the sweep: the record and its key go, the index says revoked
  // for 30 days, every job ends and every open poll hears it. The key goes first: a write that fails there changes
  // nothing (the page hears it and can try again), and one cut off before the index is written leaves an index entry
  // without a device, which no request gets past and which the sweep finishes.
  function revoke(dir, id, by) {
    const before = readIndex(), rec = readRec(dir), dev = rec.devices.find(d => d.id === id);
    if (!dev && !(before[id] && !before[id].revoked)) return false;
    if (dev) { rec.devices = rec.devices.filter(d => d.id !== id); writeRec(dir, rec); }
    saveIndex({ ...before, [id]: { dir: path.basename(dir), revoked: now() } }, before);
    const h = hubs.get(id);
    if (h) {
      for (const j of jobsOf(h)) finish(j, { status: 'refused', reason: 'unpaired' });
      for (const [run, w] of [...h.polls]) endPoll(h, run, w, [401, { error: 'revoked' }]);
      if (h.watch) cancelLater(h.watch);
      hubs.delete(id);
    }
    event(dir, id, dev ? dev.name : '', by === 'sweep' ? 'revoked' : 'unpair', { by });
    return true;
  }

  // ---- pairing ----

  function dropPending(p, why) {
    if (pending.get(p.id) !== p) return;
    pending.delete(p.id); byCode.delete(p.code); cancelLater(p.timer);
    for (const w of [...p.polls]) { cancelLater(w.timer); p.polls.delete(w); w.reply(...(why ? [401, { error: why }] : [200, { paired: true, jobs: [], cancel: [], now: now() }])); }
    if (why) {
      dropped.set(p.id, { why, until: now() + DROPPED_MS });
      event(p.dir, p.id, p.name, 'cancel', { why });
    }
  }

  async function pairRoute(ctx) {
    if (ctx.addr && !limits.pairTriesFrom(ctx.addr)) return ctx.reply(429, { error: 'busy' });
    if (!limits.pairTries('all')) return ctx.reply(429, { error: 'busy' });
    // Whoever sends this proved nothing yet: no body is read while no code waits to be used (a server where nobody pairs
    // reads none), and then a small one only (a large JSON body costs the API many times its size).
    if (!codes.size) return ctx.reply(401, { error: 'code' });
    const b = await ctx.body({ max: PAIR_BODY_MAX }), key = keyOf(b.key), code = normalCode(b.code), os = OSES.includes(b.os) ? b.os : null;
    if (!key || !code || !os || typeof b.proof !== 'string') return ctx.reply(400, { error: 'bad' });
    const c = codes.get(code), t = now();
    if (!c || c.used || t >= c.expires) return ctx.reply(401, { error: 'code' });
    const origin = originsOf(ctx.req).find(o => verify(key, canonical.pair({ origin: o, code, key: b.key }), b.proof));
    if (!origin) return ctx.reply(401, { error: 'proof' });
    if (!mayEnter(emailOf(c.dir))) return ctx.reply(401, { error: 'code' });
    c.used = true;
    const p = { id: newId(), dir: c.dir, code, key: b.key, origin, name: nameOf(b.name) || 'Device', os, osText: clean(b.osText, 60), kind: os === 'android' || b.kind === 'phone' ? 'phone' : 'computer',
      client: typeof b.client === 'string' && VERSION.test(b.client) ? b.client : null, can: Array.isArray(b.can) ? KINDS.filter(k => b.can.includes(k)) : [],
      check: checkCode(b.key), created: t, expires: t + PENDING_MS, polls: new Set(), nonces: new Map() };
    p.timer = later(() => dropPending(p, 'expired'), PENDING_MS);
    pending.set(p.id, p); byCode.set(code, p.id);
    event(c.dir, p.id, p.name, 'pairing', { osText: p.osText });
    return ctx.reply(200, { id: p.id, check: p.check, now: t });
  }
  // The poll of a device that waits for the page: answered once the page confirms or cancels, or after 50 seconds. One
  // is held open at a time, as for a paired device: a new one ends the one before.
  function pollPending(ctx, p) {
    for (const old of [...p.polls]) { cancelLater(old.timer); p.polls.delete(old); old.reply(200, { pending: true, now: now() }); }
    const w = { reply: ctx.reply };
    w.timer = later(() => { p.polls.delete(w); ctx.reply(200, { pending: true, now: now() }); }, POLL_MS);
    p.polls.add(w);
    if (ctx.res && typeof ctx.res.once === 'function') ctx.res.once('close', () => { if (p.polls.delete(w)) cancelLater(w.timer); });
  }

  // ---- how a device proves itself (clients/protocol/PROTOCOL.md, Signed requests) ----

  // Too many failed signatures: 429 for a minute, for the whole server (the guard) or for one address (a help: it can be
  // made up by whoever reaches the server directly). Only a signature the server checked counts for the whole server: a
  // refusal that cost nothing (a made-up id, header, origin, time or nonce) needs no key, so counting those would let
  // anyone keep every device out. They count for their address only.
  function failed(addr, checked = true) {
    if (checked && !limits.bad('all')) blockedAll = now() + MIN;
    if (addr && !limits.badFrom(addr)) {
      if (blockedFrom.size >= ADDRESSES_MAX) for (const [a, until] of blockedFrom) if (until <= now()) blockedFrom.delete(a);
      if (blockedFrom.size < ADDRESSES_MAX) blockedFrom.set(addr, now() + MIN);
    }
    return { no: [401, {}] };
  }
  const refused = addr => failed(addr, false);
  // Who sent this request, or why it is refused ({ no: [status, body] }). In order: the headers, whose device it is (paired,
  // waiting for the page, or unpaired lately: the last without a signature, as no key is left), the address it was sent
  // to, the time, the nonce, then the body and the signature over it, and whether the account may still come in. Nothing
  // but the cheap checks runs for a stranger: the body is only read for a device id that is known.
  async function authorize(ctx) {
    const t0 = now(), hd = (ctx.req && ctx.req.headers) || {};
    if (t0 < blockedAll || t0 < (blockedFrom.get(ctx.addr) || 0)) return { no: [429, { error: 'busy' }] };
    const id = hd['x-sleutel-device'], time = hd['x-sleutel-time'], nonce = hd['x-sleutel-nonce'], run = hd['x-sleutel-run'], sig = hd['x-sleutel-sig'];
    if (typeof id !== 'string' || !DEVICE.test(id) || typeof time !== 'string' || !/^\d{1,16}$/.test(time) || typeof nonce !== 'string' || !HEX32.test(nonce)
      || typeof run !== 'string' || !HEX32.test(run) || typeof sig !== 'string') return refused(ctx.addr);
    const index = readIndex(), entry = Object.hasOwn(index, id) ? index[id] : null;
    let who;
    if (entry && entry.revoked) return { no: [401, { error: 'revoked' }] };
    if (entry && FOLDER.test(entry.dir || '')) {
      const dir = path.join(usersDir, entry.dir), dev = readRec(dir).devices.find(d => d.id === id);
      if (!dev) return refused(ctx.addr);
      who = { id, dir, dev, key: dev.key, origin: dev.origin, nonces: hubOf(id).nonces };
    } else if (pending.has(id)) {
      const p = pending.get(id);
      who = { id, dir: p.dir, pend: p, key: p.key, origin: p.origin, nonces: p.nonces };
    } else if (dropped.has(id) && dropped.get(id).until > t0) return { no: [401, { error: dropped.get(id).why }] };
    else return refused(ctx.addr);
    if (!originsOf(ctx.req).includes(who.origin)) return refused(ctx.addr);
    if (Math.abs(t0 - Number(time)) >= SKEW_MS || Number(time) < started) return refused(ctx.addr);
    for (const [n, at] of who.nonces) if (t0 - at >= NONCE_MS) who.nonces.delete(n);
    if (who.nonces.has(nonce) || who.nonces.size >= NONCES_MAX) return refused(ctx.addr);
    let got;
    try { got = await ctx.body({ raw: true }); } catch (e) { if (e && (e.code === 413 || e.code === 400)) return { no: [e.code, { error: e.code === 413 ? 'too large' : 'bad body' }] }; throw e; }
    const text = canonical.request({ origin: who.origin, device: id, method: ctx.method, path: ctx.pathname, time, nonce, run, bodySha256: sha256hex(got.bytes) });
    if (!verify(keyOf(who.key), text, sig)) {
      // Signed with the key before the last rotation, from another run than the one that rotated: two programs held the
      // key, and one of them made a key of its own (design 3.4, 7.2). The one that rotated may still try the old key
      // once (its answer to rotate was lost); it then hears 401, as any other.
      const d = who.dev;
      if (d && d.oldKey && d.rotatedBy !== run && verify(keyOf(d.oldKey), text, sig) && mayEnter(emailOf(who.dir))) return { cloned: who };
      return failed(ctx.addr);
    }
    if (!mayEnter(emailOf(who.dir))) return { no: [401, {}] };
    // Checked again now that the body is in: a request with the same nonce that came in meanwhile is refused.
    if (who.nonces.has(nonce)) return failed(ctx.addr);
    who.nonces.set(nonce, now());
    if (who.dev) {      // unpaired or rotated while the body came in
      const dev = readRec(who.dir).devices.find(d => d.id === id);
      if (!dev || dev.key !== who.key) return { no: [401, dev ? {} : { error: 'revoked' }] };
      who.dev = dev;
    }
    return { who, run, body: got.body };
  }

  // ---- the routes of a device: /api/client/* (app.js clientGate) ----

  // A report that changed is written down at once; when it is a device was last seen, at most once an hour.
  function takeReport(who, report) {
    const r = report === undefined ? undefined : reportOf(report), t = now(), dev = who.dev;
    const news = r !== undefined && JSON.stringify(r) !== JSON.stringify(dev.report || null);
    if (!news && t - (dev.seen || 0) < SEEN_WRITE_MS) return;
    const rec = readRec(who.dir), d = rec.devices.find(x => x.id === dev.id);
    if (!d) return;
    if (news) d.report = r;
    d.seen = t;
    writeRec(who.dir, rec);
  }
  function poll(ctx, who, run, body) {
    const h = hubOf(who.id);
    takeReport(who, body.report);
    for (const jid of Array.isArray(body.acked) ? body.acked.slice(0, 100) : []) {
      const j = typeof jid === 'string' ? jobs.get(jid) : null;
      if (j && j.dev === who.id && !j.done && j.deliveredTo === run && !j.picked) { j.picked = true; cancelLater(j.timers.pickup); delete j.timers.pickup; }
    }
    const old = h.polls.get(run);
    if (old) endPoll(h, run, old, [200, { jobs: [], cancel: [], now: now() }]);      // one open poll per device and run
    h.lastPoll = now();
    const a = pollAnswer(h, run);
    if (a.fresh) return ctx.reply(200, deliver(h, run, a));
    const w = { reply: ctx.reply };
    w.timer = later(() => endPoll(h, run, w), POLL_MS);
    h.polls.set(run, w);
    if (ctx.res && typeof ctx.res.once === 'function') ctx.res.once('close', () => { if (h.polls.get(run) === w && !ctx.res.writableEnded) { h.polls.delete(run); cancelLater(w.timer); h.lastPoll = h.heard = now(); } });
  }
  function state(ctx, who, run, b) {
    const h = hubOf(who.id), j = typeof b.job === 'string' ? jobs.get(b.job) : null;
    if (j && j.dev === who.id && !j.done && (j.deliveredTo === run || !j.deliveredTo) && ['asking', 'running'].includes(b.state)) {
      if (!j.picked) { j.picked = true; j.deliveredTo = run; cancelLater(j.timers.pickup); delete j.timers.pickup; }
      j.state = b.state; j.step = Number.isSafeInteger(b.step) && b.step >= 0 ? b.step : null;
      changed(j);
    }
    // A job of this device that is over here (it was not heard for 70 seconds, or it was lost), or one this server does
    // not know (it restarted since): the page was told it ended, so the device stops it too.
    const over = typeof b.job === 'string' && JOB.test(b.job) && (j ? j.dev === who.id && !!j.done : true) ? [b.job] : [];
    return ctx.reply(200, { cancel: [...cancelsOf(h), ...over], now: now() });
  }
  // The answer of a download, for the page: the file's name, size and type, and the job that holds its bytes (in memory
  // only) for the one fetch that takes them (/paired/fetch); or why there is none, in the device's words.
  function downloadOf(j, r) {
    const f = r.files && r.files[0], name = j.act.path.split(/[\\/]/).filter(Boolean).pop();
    const no = (status, x) => ({ status, decision: r.decision, ...(x.reason || r.reason ? { reason: x.reason || r.reason } : {}), ...(x.words || r.words ? { words: x.words || r.words } : {}) });
    if (f && f.status !== 'done') return no(f.status, f);
    if (r.status !== 'done' || !f) return no(r.status === 'done' ? 'failed' : r.status, {});
    if (typeof f.data !== 'string') return { status: 'refused', decision: r.decision, reason: 'too-large', words: `“${name}” is ${sizeText(f.size || f.left || 0)}; Sleutel brings at most 2 MB from a device.` };
    const bytes = Buffer.from(f.data, 'base64');
    j.file = { name, type: typeOf(name), bytes };
    return { status: 'done', decision: r.decision, file: { name, size: bytes.length, type: j.file.type, job: j.id } };
  }
  function result(ctx, who, b) {
    const h = hubOf(who.id), j = typeof b.job === 'string' ? jobs.get(b.job) : null;
    if (!j || j.dev !== who.id || j.done) return ctx.reply(200, { ok: true, ignored: true, cancel: cancelsOf(h), now: now() });
    const r = j.download ? downloadOf(j, resultFrom(b)) : resultFrom(b);
    finish(j, j.why && r.status === 'stopped' ? whyWith(j.why, r) : r);
    return ctx.reply(200, { ok: true, cancel: cancelsOf(h), now: now() });
  }
  function rotate(ctx, who, b, run) {
    const fresh = keyOf(b.key);
    if (!fresh || b.key === who.dev.key) return ctx.reply(400, { error: 'bad' });
    if (!verify(fresh, canonical.rotate({ origin: who.dev.origin, device: who.id, key: b.key }), b.proof)) return ctx.reply(401, { error: 'proof' });
    const rec = readRec(who.dir), d = rec.devices.find(x => x.id === who.id);
    if (!d) return ctx.reply(401, { error: 'revoked' });
    d.oldKey = d.key; d.rotatedBy = run; d.key = b.key; d.keyAt = now();      // the old one only to see a copy of it (authorize)
    writeRec(who.dir, rec);
    event(who.dir, who.id, d.name, 'rotate');
    return ctx.reply(200, { ok: true, keyAt: d.keyAt });
  }

  async function handle(ctx) {
    const route = ctx.path.slice('/client/'.length);
    if (ctx.method === 'GET') return route === 'version' ? ctx.reply(200, { version: clientVersion, now: now() }) : ctx.reply(404, { error: 'Not found' });
    if (ctx.method !== 'POST' || !CLIENT_ROUTES.includes(route)) return ctx.reply(404, { error: 'Not found' });
    if (route === 'pair') return pairRoute(ctx);
    const ok = await authorize(ctx);
    if (ok.cloned) { markCloned(ok.cloned.dir, ok.cloned.id); return ctx.reply(401, { error: 'cloned' }); }
    if (ok.no) return ctx.reply(...ok.no);
    const { who, run, body } = ok;
    if (who.pend) {
      if (route !== 'poll') return ctx.reply(401, {});
      // The page confirmed or cancelled the pairing while the body of this poll came in (authorize reads it): it hears
      // that now, as a poll that was waiting did (dropPending), and is not held 50 seconds as a poll that still waits.
      if (pending.get(who.id) !== who.pend) {
        const d = dropped.get(who.id);
        return d && d.until > now() ? ctx.reply(401, { error: d.why }) : ctx.reply(200, { paired: true, jobs: [], cancel: [], now: now() });
      }
      return pollPending(ctx, who.pend);
    }
    if (route === 'bye') { revoke(who.dir, who.id, 'device'); return ctx.reply(200, { ok: true }); }
    if (who.dev.state === 'cloned') return ctx.reply(401, { error: 'cloned' });
    const h = hubOf(who.id);
    h.heard = now();
    if (meet(h, run, who.dir, who.dev) === 'cloned') { markCloned(who.dir, who.id); return ctx.reply(401, { error: 'cloned' }); }
    watch(h);
    if (route === 'poll') return poll(ctx, who, run, body);
    if (route === 'state') return state(ctx, who, run, body);
    if (route === 'result') return result(ctx, who, body);
    return rotate(ctx, who, body, run);
  }

  // ---- the routes of the page: /api/paired/* (signed in, as every route) ----

  const deviceOf = (a, id) => (typeof id === 'string' && DEVICE.test(id) ? readRec(a.dir).devices.find(d => d.id === id) : undefined);
  // Changes one device of the account; 404 when it has none by that id.
  function change(a, id, fn) {
    const rec = readRec(a.dir), d = typeof id === 'string' ? rec.devices.find(x => x.id === id) : undefined;
    if (!d) return null;
    fn(d, rec);
    writeRec(a.dir, rec);
    return d;
  }
  const ownJob = (a, id) => { const j = typeof id === 'string' ? jobs.get(id) : null; return j && j.dir === a.dir ? j : null; };
  // A page request that is closed before it was answered (the page went, or its Stop): the job is cancelled.
  function cancelOnClose(res, j, answered) {
    if (res && typeof res.once === 'function') res.once('close', () => { if (!answered() && !(res.writableEnded && res.headersSent)) cancel(j); });
  }

  // A job of the page for one of its devices (an act, or a download): refused at once when the device is unpaired, marked
  // cloned or Pause all is on, when what it asks is no act a device can do (makeAct gives null), when a Stop named it
  // before it came, or past the limits; else queued, and answered with its result within 2 seconds, or its state.
  async function queueJob(a, b, makeAct, { reply, res, download = false }) {
    const dev = deviceOf(a, b.device), ref = typeof b.ref === 'string' && REF.test(b.ref) ? b.ref : null;
    if (!dev) return reply(200, { done: { status: 'refused', reason: 'unpaired' } });
    if (dev.state === 'cloned') return reply(200, { done: { status: 'refused', reason: 'cloned' } });
    if (readRec(a.dir).pausedAll) return reply(200, { done: { status: 'refused', reason: 'paused-all' } });
    const job = makeAct();
    if (!job) return reply(400, { error: 'This is no act a device can do.' });
    if (ref && stoppedBefore(a.dir, ref)) return reply(200, { done: { status: 'stopped', reason: 'stopped-in-sleutel' } });
    if (!limits.acts(dev.id) || !limits.actsOfAccount(a.dir)) return reply(429, { error: 'Too many actions on your devices in a minute. Wait a moment.' });
    const h = hubOf(dev.id), t = now(), chat = b.chat && typeof b.chat === 'object' ? b.chat : {}, secret = chat.private === true;
    const j = { id: 'j-' + base32(random(8), 12), dev: dev.id, dir: a.dir, name: dev.name, private: secret, ref, download, file: null,
      chat: { id: isId(chat.id) ? chat.id : null, title: secret ? 'A private chat' : clean(chat.title, 200) || 'A chat' },
      from: b.from === 'terminal' ? 'terminal' : 'model', to: clean(b.to, 60), tainted: Array.isArray(b.tainted) ? TAINTS.filter(x => b.tainted.includes(x)) : [],
      act: job, created: t, state: 'queued', step: null, deliveredTo: null, sends: 0, picked: false, cancelled: false, toldCancel: new Set(), done: null, waiters: new Set(), timers: {} };
    if (!online(h)) { jobs.set(j.id, j); finish(j, { status: 'offline', seen: seenOf(dev, h) }); return reply(200, { done: j.done }); }
    if (jobsOf(h).filter(x => !x.done).length >= QUEUE_MAX) return reply(200, { done: { status: 'busy' } });
    jobs.set(j.id, j); h.queue.push(j.id);
    j.timers.pickup = later(() => { if (!j.picked) finish(j, { status: 'offline', seen: seenOf(dev, hubs.get(dev.id)) }); }, PICKUP_MS);
    j.timers.lost = later(() => finish(j, { status: 'failed', reason: 'lost' }), LOST_MS);
    let answered = false;
    cancelOnClose(res, j, () => answered);
    wake(h);
    await waitFor(j, 'queued', null, ACT_MS);
    answered = true;
    return reply(200, stateOf(j));
  }

  const routes = [
    ['GET', '/paired', ({ account: a, reply }) => {
      const rec = readRec(a.dir);
      return reply(200, { devices: rec.devices.map(d => view(d, hubs.get(d.id))), pausedAll: rec.pausedAll });
    }],
    ['POST', '/paired/code', ({ account: a, req, reply }) => {
      if (!limits.codes(a.dir)) return reply(429, { error: 'You made 10 pairing codes in the last hour. Use one of those, or wait a while.' });
      let code = '';
      for (let k = 0; k < 10 && (!code || codes.has(code)); k++) code = base32(random(5), 8).toUpperCase();
      if (codes.has(code)) return reply(503, { error: 'No new pairing code could be made. Try again.' });
      const t = now();
      codes.set(code, { dir: a.dir, expires: t + CODE_MS, used: false });
      later(() => codes.delete(code), CODE_MS);
      const origin = pageOrigin(req);
      // now: the page counts the code's minutes down by the server's clock, which the browser's can be minutes off.
      return reply(200, { code: shownCode(code), expires: t + CODE_MS, now: t, link: origin ? `${origin}/#pair=${shownCode(code)}` : null });
    }],
    ['POST', '/paired/pending', async ({ account: a, body, reply }) => {
      const code = normalCode((await body()).code), p = pending.get(byCode.get(code)), c = codes.get(code);
      if (p && p.dir === a.dir) return reply(200, { device: { id: p.id, name: p.name, os: p.os, osText: p.osText, kind: p.kind, check: p.check } });
      if (c && c.dir === a.dir && !c.used && now() < c.expires) return reply(200, { waiting: true, expires: c.expires });
      return reply(200, { expired: true });
    }],
    ['POST', '/paired/confirm', async ({ account: a, body, reply }) => {
      const b = await body(), p = typeof b.id === 'string' ? pending.get(b.id) : null;
      if (!p || p.dir !== a.dir || now() >= p.expires) return reply(404, { error: 'This device no longer waits to be paired. Make a new code.' });
      const rec = readRec(a.dir);
      if (rec.devices.length >= DEVICES_MAX) return reply(409, { error: `This account has ${DEVICES_MAX} paired devices, the most it can have. Unpair one first.` });
      const t = now(), dev = { id: p.id, name: p.name, kind: p.kind, os: p.os, osText: p.osText, client: p.client, key: p.key, keyAt: t, origin: p.origin, state: 'paired',
        created: t, seen: t, report: { terms: Object.fromEntries(KINDS.map(k => [k, 'off'])), paused: false, locked: false, can: p.can }, pageAsks: 'never' };
      const before = readIndex();
      saveIndex({ ...before, [p.id]: { dir: path.basename(a.dir) } }, before);
      rec.devices.push(dev);
      writeRec(a.dir, rec);
      dropPending(p, null);
      event(a.dir, dev.id, dev.name, 'pair', { osText: dev.osText });
      return reply(200, { device: view(dev, null) });
    }],
    ['POST', '/paired/cancel', async ({ account: a, body, reply }) => {
      const b = await body(), p = typeof b.id === 'string' ? pending.get(b.id) : null;
      if (!p || p.dir !== a.dir) return reply(404, { error: 'No such pairing.' });
      dropPending(p, 'cancelled');
      return reply(200, { ok: true });
    }],
    ['POST', '/paired/rename', async ({ account: a, body, reply }) => {
      const b = await body(), name = nameOf(b.name);
      if (!name) return reply(400, { error: 'A device needs a name.' });
      const d = change(a, b.id, x => { x.name = name; });
      if (!d) return reply(404, { error: 'No such device.' });
      event(a.dir, d.id, name, 'rename');
      return reply(200, { device: view(d, hubs.get(d.id)) });
    }],
    ['POST', '/paired/asks', async ({ account: a, body, reply }) => {
      const b = await body();
      if (!ASKS.includes(b.pageAsks)) return reply(400, { error: 'pageAsks is never, risky or always.' });
      const d = change(a, b.id, x => { x.pageAsks = b.pageAsks; });
      return d ? reply(200, { device: view(d, hubs.get(d.id)) }) : reply(404, { error: 'No such device.' });
    }],
    ['POST', '/paired/unpair', async ({ account: a, body, reply }) => {
      const b = await body();
      if (!deviceOf(a, b.id)) return reply(404, { error: 'No such device.' });
      revoke(a.dir, b.id, 'page');
      return reply(200, { ok: true });
    }],
    ['POST', '/paired/pause', async ({ account: a, body, reply }) => {
      const on = (await body()).on === true, rec = readRec(a.dir);
      rec.pausedAll = on;
      writeRec(a.dir, rec);
      if (on) for (const d of rec.devices) { const h = hubs.get(d.id); if (h) for (const j of jobsOf(h)) cancel(j, { status: 'refused', reason: 'paused-all' }); }
      event(a.dir, '', '', 'pause-all', { on });
      return reply(200, { pausedAll: on });
    }],
    ['POST', '/paired/act', async ({ account: a, body, reply, res }) => {
      const b = await body();
      return queueJob(a, b, () => actOf(b.job), { reply, res });
    }],
    // A download (P11): the person pressed a file under the reply, one the AI wrote in <folder>/Sleutel out or one it read
    // that is not text. It goes to the device as a read for: download, which the device decides by its terms as any read
    // (it asks as the terms say, and sends a text file only from Sleutel out), and once the device sent it, /paired/fetch
    // gives its bytes once. Nothing the AI reads: no taint, and no text of it anywhere but in the person's browser.
    ['POST', '/paired/download', async ({ account: a, body, reply, res }) => {
      const b = await body(), f = fileItem({ op: 'read', folder: b.folder, path: b.path, for: 'download' }, true);
      if (!f || !inFolder(f.path)) return reply(400, { error: 'Only a file in one of the device\'s folders can be downloaded.' });
      return queueJob(a, { ...b, from: 'model', tainted: [] }, () => ({ do: 'files', ...f }), { reply, res, download: true });
    }],
    // The bytes of a download the device sent, once: they leave the server's memory with this answer.
    ['POST', '/paired/fetch', async ({ account: a, body, reply, res }) => {
      const j = ownJob(a, (await body()).job);
      if (!j || !j.download || !j.file) return reply(404, { error: 'This file is no longer on the Sleutel server. Press it again to ask the device for it.' });
      const { name, type, bytes } = j.file;
      j.file = null;
      res.writeHead(200, { 'content-type': type, 'content-length': bytes.length, 'content-disposition': dispositionOf(name), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      return res.end(bytes);
    }],
    ['POST', '/paired/wait', async ({ account: a, body, reply, res }) => {
      const b = await body(), j = ownJob(a, b.job);
      if (!j) return reply(200, { done: { status: 'failed', reason: 'lost' } });
      let answered = false;
      cancelOnClose(res, j, () => answered);
      await waitFor(j, b.state, Number.isSafeInteger(b.step) ? b.step : null, WAIT_MS);
      answered = true;
      return reply(200, stateOf(j));
    }],
    ['POST', '/paired/stop', async ({ account: a, body, reply }) => {
      const b = await body();
      let stopped = 0;
      for (const id of Array.isArray(b.jobs) ? b.jobs.slice(0, 100) : []) { const j = ownJob(a, id); if (j && cancel(j)) stopped++; }
      for (const ref of Array.isArray(b.refs) ? b.refs.slice(0, 100) : []) {
        if (typeof ref !== 'string' || !REF.test(ref)) continue;
        const named = [...jobs.values()].filter(j => j.dir === a.dir && j.ref === ref);
        for (const j of named) if (cancel(j)) stopped++;
        if (!named.length) stopLater(a.dir, ref);
      }
      return reply(200, { ok: true, stopped });
    }],
  ];

  // ---- the hourly sweep, and the start ----

  // Devices unseen for 180 days are unpaired; what the index keeps of an unpaired device goes after 30 days, and so does
  // an entry whose account no longer holds that device.
  function sweep() {
    stopsPast();
    try {
      const t = now(), before = readIndex(), next = { ...before }, unseen = [];
      let gone = false;
      for (const [id, e] of Object.entries(before)) {
        if (!DEVICE.test(id) || !e || typeof e !== 'object' || !FOLDER.test(e.dir || '')) { delete next[id]; gone = true; continue; }
        if (e.revoked) { if (!(t - e.revoked < REVOKED_MS)) { delete next[id]; gone = true; } continue; }
        const dir = path.join(usersDir, e.dir), dev = readRec(dir).devices.find(d => d.id === id);
        if (!dev || !(t - (seenOf(dev, hubs.get(id)) || dev.created || 0) < UNSEEN_MS)) unseen.push(dir + '\n' + id);
      }
      if (gone) saveIndex(next, before);
      for (const x of unseen) { const [dir, id] = x.split('\n'); revoke(dir, id, 'sweep'); }
      for (const [id, d] of dropped) if (d.until <= t) dropped.delete(id);
    } catch (e) { log('the sweep of paired devices failed:', e.message); }
  }
  // At the start: the count for the updater as the index says, also when a crash or a restored backup left another one.
  function start() {
    try {
      const x = readIndex();
      if (Object.keys(x).length || readCount() !== null) writeCount(pairedIn(x));
    } catch (e) { log('the count of paired devices could not be written:', e.message); }
  }

  return { routes, clientGate: { under: '/client/', handle }, sweep, start };
}

// The limits of this part (design 3.5), each a createLimiter of lib/limiter.js on the clock now; server.js and the tests
// both take them from here.
function limitsOf(createLimiter, now) {
  return { codes: createLimiter({ max: 10, per: 3600e3, now }), acts: createLimiter({ max: 60, now }), actsOfAccount: createLimiter({ max: 120, now }),
    pairTries: createLimiter({ max: 100, now }), pairTriesFrom: createLimiter({ max: 20, now, most: ADDRESSES_MAX }), bad: createLimiter({ max: 300, now }),
    badFrom: createLimiter({ max: 30, now, most: ADDRESSES_MAX }) };
}

module.exports = createPaired;
Object.assign(module.exports, { canonical, checkCode, normalCode, shownCode, verifyText, reportOf, homeless, limitsOf });
