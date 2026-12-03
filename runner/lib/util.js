'use strict';
// Small helpers that several parts of the runner use and that belong to none of them.
// Nothing here remembers anything or reaches outside (no Docker, no files, no clock, no settings).
const crypto = require('crypto');

const hash = s => crypto.createHash('sha256').update(s).digest('hex');
// An error for the one who asked: code is the HTTP status of the answer, message is text that person may read.
const fail = (code, message) => Object.assign(new Error(message), { code });
// A number within bounds, or the default when what was given is not a number.
const range = (v, lo, hi, dflt) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };
// Lists of NAME=value joined into one, where a later list wins over an earlier one.
function envList(...lists) { const m = new Map(); for (const l of lists) for (const kv of l || []) { const i = kv.indexOf('='); m.set(i < 0 ? kv : kv.slice(0, i), kv); } return [...m.values()]; }

module.exports = { hash, fail, range, envList };
