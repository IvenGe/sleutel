'use strict';
// What each person spends on the site's Claude key (SITE_ANTHROPIC_KEY), kept on the server per account: the ledger
// (createLedger), and the meter (createMeter), which follows one message on the road to Claude and adds what it cost
// when it ends. Not here: reading an answer's usage (usage.js), the prices (prices.js), the road itself (claude-route.js).
const path = require('path');
const createUsage = require('./usage');
const { costOf } = require('./prices');

// A file of its own, not spend.json: the person can read and clear that one (GET and DELETE /spend), and no route of the
// person reads or clears this one.
const FILE = 'site-ledger.json';
const MONTH = /^\d{4}-\d{2}$/;
// A model as a row of the ledger: the served id cut to 100 characters, when it holds nothing but these; else '?', which
// costs the most of the table. Rows are kept in objects without a prototype, so that a model named __proto__ is a row.
const MODEL = /^[\w.:@/-]+$/;
const keyOf = model => { const id = typeof model === 'string' ? model.slice(0, 100) : ''; return MODEL.test(id) ? id : '?'; };
const rowName = k => k === '?' || (k.length <= 100 && MODEL.test(k));
const whole = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
// The month of a moment: its calendar month in UTC, so that a limit starts again at 00:00 UTC on the 1st.
const monthOf = t => new Date(t).toISOString().slice(0, 7);
const bare = () => Object.create(null);
const emptyRow = () => ({ in: 0, out: 0, cr: 0, cw: 0, n: 0, cost: 0 });

// The months of a file as the ledger keeps them, numbers only; null when the file holds no ledger.
function monthsOf(kept) {
  if (!isObject(kept) || !isObject(kept.months)) return null;
  const months = bare();
  for (const name of Object.keys(kept.months)) {
    const m = kept.months[name];
    if (!MONTH.test(name) || !isObject(m)) continue;
    const by = bare(), rows = isObject(m.by) ? m.by : {};
    for (const k of Object.keys(rows)) if (rowName(k) && isObject(rows[k])) by[k] = { in: whole(rows[k].in), out: whole(rows[k].out), cr: whole(rows[k].cr), cw: whole(rows[k].cw), n: whole(rows[k].n), cost: whole(rows[k].cost) };
    months[name] = { cost: whole(m.cost), n: whole(m.n), by };
  }
  return months;
}

// files: lib/files.js (readJsonIfThere, writeJsonDurable, rename). now: the clock. later(fn, ms) and cancel(t): a timer,
// so that a file is written at most every flushMs (an answer is in memory, and seen by month(), at once). log: where a
// failure is told, by the account folder's name and the error's code: never a path (under users/ it names an account)
// or an address. keepMonths: how many months a file keeps, the newest by name.
function createLedger({ files, now, later, cancel, log = () => {}, flushMs = 5000, keepMonths = 13 }) {
  // Per account folder: months (null until the file was read), what came while it could not be read (waiting), whether
  // memory holds more than the file (dirty), and the months added to since the last write (touched).
  const accounts = new Map(), held = new Map();
  let timer = null, saidAt = -Infinity;
  const fileOf = dir => path.join(dir, FILE);
  const accountOf = dir => { if (!accounts.has(dir)) accounts.set(dir, { months: null, waiting: [], dirty: false, touched: new Set() }); return accounts.get(dir); };
  // A disk that refuses refuses again and again: it is told at most once a minute.
  const said = (what, dir, e) => {
    if (now() - saidAt < 60000) return;
    saidAt = now(); log(`the ledger of the site's key ${what} (folder ${path.basename(dir)}): ${(e && (e.code || e.name)) || 'unknown error'}`);
  };

  function put(acc, { at, key, used, cost }) {
    const name = monthOf(at), m = acc.months[name] || (acc.months[name] = { cost: 0, n: 0, by: bare() }), row = m.by[key] || (m.by[key] = emptyRow());
    m.cost += cost; m.n += 1;
    for (const k of ['in', 'out', 'cr', 'cw']) row[k] += used[k];
    row.n += 1; row.cost += cost;
    acc.touched.add(name);
  }
  // Reads an account's file at its first use. None: an empty ledger. No JSON, or no ledger in it: set aside under a name
  // of its own, and counting starts again. A read the disk refuses: false, and what comes waits in memory until a read
  // works (each flush tries again), as a ledger taken for empty would start the person's month again at $0.
  function load(dir, acc) {
    if (acc.months) return true;
    let kept;
    try { kept = files.readJsonIfThere(fileOf(dir)); }
    catch (e) { if (!(e instanceof SyntaxError)) { said('could not be read', dir, e); return false; } kept = null; }
    let months = kept === undefined ? bare() : monthsOf(kept);
    if (!months) {
      const aside = `${fileOf(dir)}.broken-${now()}`;
      try { files.rename(fileOf(dir), aside); } catch (e) { said('could not be set aside', dir, e); return false; }
      log(`the ledger of the site's key in folder ${path.basename(dir)} held no ledger: it is kept as ${path.basename(aside)}, and counting starts again`);
      months = bare();
    }
    acc.months = months;
    for (const item of acc.waiting.splice(0)) put(acc, item);
    return true;
  }
  const soon = () => { if (timer === null) timer = later(() => { timer = null; flush(); }, flushMs); };

  // Adds one answer on the site's key to the ledger of the account in dir, at the month of this moment. usage: { in, out,
  // cr, cw, cw1h, searches, fast, geo } (usage.js). Never throws: the road and the tasks go on whatever the ledger does.
  function add(dir, { model, usage } = {}) {
    try {
      const u = isObject(usage) ? usage : {}, key = keyOf(model), used = { in: whole(u.in), out: whole(u.out), cr: whole(u.cr), cw: whole(u.cw) };
      const cost = costOf(key, u);
      if (!cost && !used.in && !used.out && !used.cr && !used.cw) return;      // nothing counted: nothing written down
      const acc = accountOf(dir), item = { at: now(), key, used, cost };
      if (load(dir, acc)) put(acc, item); else acc.waiting.push(item);
      acc.dirty = true; soon();
    } catch (e) { said('could not take an answer', dir, e); }
  }
  // Writes every account that memory holds more of, durably (a crash or a power cut leaves the old file or the new one,
  // never an empty one). The newest keepMonths months by name are kept, and every month added to since the last write:
  // by name and not by their distance from now(), so that a clock set wrong for a moment drops no month. A write that
  // fails is tried again at the next flush.
  function flush() {
    if (timer !== null) { cancel(timer); timer = null; }
    let again = false;
    for (const [dir, acc] of accounts) {
      if (!acc.dirty) continue;
      if (!load(dir, acc)) { again = true; continue; }
      const names = Object.keys(acc.months).sort(), keep = new Set([...names.slice(-keepMonths), ...acc.touched]);
      for (const name of names) if (!keep.has(name)) delete acc.months[name];
      try { files.writeJsonDurable(fileOf(dir), { v: 1, months: acc.months }); acc.dirty = false; acc.touched.clear(); }
      catch (e) { said('could not be written', dir, e); again = true; }
    }
    if (again) soon();
  }
  // What the account in dir spent in the UTC month of the moment at: { cost (micro-dollars), n (answers), by: { model:
  // { in, out, cr, cw, n, cost } } }, a copy. Throws while the account's file cannot be read.
  function month(dir, at = now()) {
    const acc = accountOf(dir);
    if (!load(dir, acc)) throw Object.assign(new Error("the ledger of the site's key could not be read just now"), { code: 'ELEDGER' });
    const m = acc.months[monthOf(at)];
    return m ? JSON.parse(JSON.stringify(m)) : { cost: 0, n: 0, by: {} };
  }
  // Micro-dollars held for the account in dir while something is in flight that has not been added yet; memory only.
  // Gives the release, which counts once.
  function reserve(dir, amount) {
    const n = whole(amount);
    held.set(dir, (held.get(dir) || 0) + n);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      const left = (held.get(dir) || 0) - n;
      if (left > 0) held.set(dir, left); else held.delete(dir);
    };
  }
  return { add, month, flush, reserve, held: dir => held.get(dir) || 0 };
}

const MOST_IN = 1e6, MOST_OUT = 128000;      // the most input a request takes, and the most output an answer can hold

// The meter of the road to Claude (claude-route.js) on a ledger: begin(ctx, { length }) for every message (ctx as a
// route gets it, with account.dir; length: its content-length when the caller gave one, which counting what came does
// not need) gives m, told as the message
// goes: m.sent(bytes) once all of it went to Anthropic, m.answer(status, contentType) when the answer began,
// m.piece(buf) for each piece of it, m.end() when the call is over however it ended. end adds what the answer used, once,
// and never throws. endAll() ends every message in flight as cut off (the signal handler, before the ledger's flush).
function createMeter({ ledger, now }) {
  const open = new Set();
  function begin(ctx) {
    const dir = ctx && ctx.account && ctx.account.dir;
    let sentAt = null, sentBytes = 0, status = null, usage = null, ended = false;
    // What the message used: what its answer says. When that could not be read, a message that went whole to Anthropic
    // and got a 2xx or no answer at all is counted at the most of the table: its input as a token for every three bytes
    // it sent, and its output as the larger of what came and a token for every 20 ms since it went, as Anthropic may
    // have made and billed the whole answer (a connection that broke, a 504 after a silent wait, a caller who left).
    // An error answer, and a message that never went whole, cost nothing.
    function counted() {
      const r = usage ? usage.result() : null;
      if (r && r.read) return { model: r.model, usage: r.usage };
      if (sentAt === null || (status !== null && !(status >= 200 && status <= 299))) return null;
      const out = Math.min(MOST_OUT, Math.max(r ? r.usage.out : 0, Math.ceil(Math.max(0, now() - sentAt) / 20)));
      return { model: '?', usage: { in: Math.min(MOST_IN, Math.ceil(sentBytes / 3)), out } };
    }
    const m = {
      sent(bytes) { if (sentAt === null) { sentAt = now(); sentBytes = whole(bytes); } },
      answer(code, type) { if (status === null) { status = code; usage = createUsage(code, type, now); } },
      piece(buf) { if (usage && !ended) usage.piece(buf); },
      end() {
        if (ended) return;
        ended = true; open.delete(m);
        try { const what = dir && counted(); if (what) ledger.add(dir, what); } catch {}      // a fault of the meter never reaches the road
      },
    };
    open.add(m);
    return m;
  }
  return { begin, endAll: () => { for (const m of [...open]) m.end(); } };
}

module.exports = { createLedger, createMeter, FILE };
