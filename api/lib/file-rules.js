'use strict';
// The rules of the files a person keeps on the server (SERVER-FILES): what the id of a file looks like, how a file
// is cut into parts, what a create may ask for, what a Range header asks for, and when a file goes. Pure: no disk,
// no clock and no settings of its own; the time and the limits are handed in. The disk is file-store.js, the routes
// and the removals are chat-files.js.

// The id of a file, made by the page (16 random bytes in base64url: 22 characters). A fid is a file of one chat: the
// same fid under another chat is another file. Ids come from the browser and end up in folder names, so anything else
// is turned away, as ids.js does for chats.
const FID = /^[A-Za-z0-9_-]{16,64}$/;
const isFid = v => typeof v === 'string' && FID.test(v);
// The number of a part, as it is written in the address: 0 to 9999, no leading zeros.
const N = /^(0|[1-9][0-9]{0,3})$/;
// The sha256 of a part, as the page sends it in x-sha256.
const isSha = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

// Constants of the store, not settings: the smallest part, the most parts of one file, the most files and uploads of
// one account, the parts of one account that may come in at once, how long the files of a chat the server does not
// know wait (a chat still being made), and how long an unfinished upload waits.
const PART_MIN = 65536, MAX_PARTS = 10000, MAX_FILES = 10000, PARALLEL = 4;
const HOUR = 3600e3, DAY = 24 * HOUR, WAIT_MS = 7 * DAY, UPLOAD_MS = 24 * HOUR;

// How many parts a file of size bytes has in parts of part bytes, and how many bytes part n holds: every part but the
// last holds part bytes exactly, the last what is left.
const partsOf = (size, part) => Math.ceil(size / part);
const want = (size, part, n) => { const parts = partsOf(size, part); return n < parts - 1 ? part : size - part * (parts - 1); };

// What a create asks for, {size, part} (other keys are ignored), against the limits (config.files: maxFile, part =
// the largest part). null when it may be made, else [status, body] to answer with: the size first, then the limit,
// then the part.
function checkCreate(body, limits) {
  const { size, part } = body && typeof body === 'object' ? body : {};
  if (!Number.isSafeInteger(size) || size < 1) return [400, { error: 'size' }];
  if (size > limits.maxFile) return [413, { error: 'too large', maxFile: limits.maxFile }];
  if (!Number.isSafeInteger(part) || part < PART_MIN || part > limits.part || partsOf(size, part) > MAX_PARTS) return [400, { error: 'part', min: PART_MIN, max: limits.part }];
  return null;
}
// Is there room for a new file of size bytes? used and count: what the account keeps now (the declared sizes of its
// files and uploads, and how many there are); free: the free space of the data disk; takes: what the new file takes
// on that disk (size; 0 for a copy, whose parts are links to those of a finished file: the quota counts it all the
// same). null when there is, else [507, body]: the quota first, then the count, then the disk (limits: quota, minFree).
function checkRoom(size, limits, { used, count, free, takes = size }) {
  if (used + size > limits.quota) return [507, { error: 'quota', used, quota: limits.quota }];
  if (count >= MAX_FILES) return [507, { error: 'count', max: MAX_FILES }];
  if (free - takes < limits.minFree) return [507, { error: 'disk' }];
  return null;
}

// The floor of sync: the room the disk keeps under chats, settings, projects, shared links and scheduled tasks, which go
// on inside the room that server files and project files leave them (FILES_MIN_FREE_MB, minFree): the last 64 MB of the
// disk, or minFree if that is lower; none (nothing refused) with a minFree of 0. noRoom(free, dir, bytes, minFree):
// would writing bytes more take the disk of the account folder dir under it? free(dir): the free space of that disk
// (file-store.js free); without it nothing is refused.
const SYNC_FLOOR = 64 * 1024 * 1024;
const syncFloor = minFree => Math.min(SYNC_FLOOR, minFree > 0 ? minFree : 0);
const noRoom = (free, dir, bytes, minFree) => !!free && syncFloor(minFree) > 0 && free(dir) - bytes < syncFloor(minFree);

// What a Range header asks of a file of size bytes: {start, end} (end included) for one byte range (a-b, a- or -k),
// 'unsatisfiable' for one that starts at or past the end (or a suffix of 0: the answer is 416), and null for the whole
// file: no header, several ranges, or a header that is no byte range (as RFC 9110 lets a server do).
function parseRange(header, size) {
  // A real byte range is short (bytes=<16 digits>-<16 digits>); a longer header is no range (the whole file), and is
  // never handed to the pattern below, whose spaces around an empty number take time that grows with the square of
  // the header's length: a long header would hold up the one event loop that serves every account.
  if (typeof header !== 'string' || header.length > 100) return null;
  const m = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header);
  if (!m || (m[1] === '' && m[2] === '')) return null;
  if (m[1] === '') {
    const k = Number(m[2]);
    return k === 0 ? 'unsatisfiable' : { start: Math.max(0, size - k), end: size - 1 };
  }
  const start = Number(m[1]), end = m[2] === '' ? Infinity : Number(m[2]);
  if (end < start) return null;      // a-b with b before a is no range at all
  if (start >= size) return 'unsatisfiable';
  return { start, end: Math.min(end, size - 1) };
}

// When a file goes, from the state of its chat (never from what the chat refers to: the server cannot read a sealed
// chat). row: {state, deletedAt, at, done} with state 'live' | 'trash' | 'proposal' | 'deleted' | 'waiting' (as
// chat-files.js reads it), deletedAt the revision of the delete (d), at the last create, part or done of the file,
// done its finish (0: an upload). graceMs: FILES_GRACE_DAYS. Gives {due: when a sweep removes it (ms), null when it
// stays; go: whether that is now or before}.
//   upload (done 0), any chat     → min(at + 24 h, the row below)
//   live, trash or proposal       → never (a chat in the trash or a waiting proposal can still come back)
//   deleted at d, at <= d         → d + grace (0: at once)
//   deleted at d, at > d          → at + 7 days (it came after the delete: a device that had not heard of it)
//   waiting                       → at + 7 days (a chat still being made, or one the server lost)
// A tombstone that is no number counts as waiting: nothing goes earlier than it would without it.
function fileFate({ state, deletedAt, at, done }, now, graceMs) {
  let due;
  if (state === 'live' || state === 'trash' || state === 'proposal') due = null;
  else if (state === 'deleted' && Number.isFinite(deletedAt)) due = at <= deletedAt ? deletedAt + graceMs : at + WAIT_MS;
  else due = at + WAIT_MS;
  if (!done) due = due === null ? at + UPLOAD_MS : Math.min(at + UPLOAD_MS, due);
  return { due, go: due !== null && now >= due };
}

// The limits as GET /files tells them to the page, from config.files (bytes and ms).
const limitsOf = files => ({ maxFile: files.maxFile, partMin: PART_MIN, partMax: files.part, quota: files.quota, graceDays: files.graceMs / DAY,
  waitDays: WAIT_MS / DAY, uploadHours: UPLOAD_MS / HOUR, parallel: PARALLEL });

module.exports = { FID, isFid, N, isSha, PART_MIN, MAX_PARTS, MAX_FILES, PARALLEL, WAIT_MS, UPLOAD_MS, partsOf, want, checkCreate, checkRoom, syncFloor, noRoom, parseRange, fileFate, limitsOf };
