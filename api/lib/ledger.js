'use strict';
// What each person spends on the site's Claude key (SITE_ANTHROPIC_KEY), kept on the server per account: the ledger
// (createLedger); the limits of each person a month (createLimits: SITE_ANTHROPIC_LIMIT and the file of limits); and the
// meter (createMeter), which follows one message on the road to Claude, holds what it may cost while it runs, refuses one
// over the limit, and adds what it cost when it ends, and holds the most a scheduled task may cost while it runs. Not here:
// reading an answer's usage (usage.js), the prices (prices.js), the road itself (claude-route.js).
const path = require('path');
const createUsage = require('./usage');
const { costOf, TOP } = require('./prices');
const { addressOf } = require('./auth');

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
  function monthAt(dir, at) {
    const acc = accountOf(dir);
    if (!load(dir, acc)) throw Object.assign(new Error("the ledger of the site's key could not be read just now"), { code: 'ELEDGER' });
    return acc.months[monthOf(at)] || null;
  }
  function month(dir, at = now()) {
    const m = monthAt(dir, at);
    return m ? JSON.parse(JSON.stringify(m)) : { cost: 0, n: 0, by: {} };
  }
  // Only the cost of that month, in micro-dollars, without a copy: the limit asks it for every message and every piece of
  // a stream that runs past it. Throws as month() does.
  function spent(dir, at = now()) { const m = monthAt(dir, at); return m ? m.cost : 0; }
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
  return { add, month, spent, flush, reserve, held: dir => held.get(dir) || 0 };
}

const MOST_IN = 1e6, MOST_OUT = 128000;      // the most input a request takes, and the most output an answer can hold

/* ---------------- the limit of each person a month ---------------- */
// An amount of the file of limits and of SITE_ANTHROPIC_LIMIT: dollars with at most two decimals, in micro-dollars.
const AMOUNT = /^(\d+)(?:\.(\d{1,2}))?$/;
const microOf = (dollars, cents) => Math.min(Number.MAX_SAFE_INTEGER, Number(dollars) * 1e6 + Number((cents || '').padEnd(2, '0')) * 1e4);
// One address, as the file names it (OWNER_EMAIL is checked the same way).
const ADDRESS = /^[^\s@,;=]+@[^\s@,;=]+$/;
// The lines of a file of limits: 'address = dollars' or 'address = none' (no limit), # for a comment, blank lines.
// The address is trimmed and in lower case, and the last line of an address wins. A line that names an address but no
// amount ('= $5', a second '=', nothing after it) gives that address 0 until it is put right, so that a typo never lifts
// a limit; a line that names no address is passed over. A line whose address holds a character that looks like another
// (auth.js addressOf: U+212A KELVIN SIGN + ate@ would be kate@ in lower case, and no sign-in gives it now; a capital
// outside A to Z) is a bad line whose amount is nobody's: the address the server read it as before, in lower case, keeps
// its own line, and without one has the limit 0 until it is put right, so that the update never lifts that limit.
// Gives { lines: Map address -> micro-dollars or null, bad: [line numbers] }.
function parseLimits(text) {
  const lines = new Map(), bad = [], before = new Set();
  String(text).split(/\r?\n/).forEach((raw, i) => {
    const t = raw.replace(/(^|\s)#.*$/, '').trim();
    if (!t) return;
    const eq = t.indexOf('='), left = (eq < 0 ? t : t.slice(0, eq)).trim(), right = eq < 0 ? null : t.slice(eq + 1).trim();
    const word = left.split(/\s+/)[0].replace(/[:;,]+$/, ''), name = addressOf(word);      // 'friend@example.test: 5' still names friend
    if (name === null) { const was = addressOf(word.toLowerCase()); if (was !== null && ADDRESS.test(was)) before.add(was); bad.push(i + 1); return; }
    if (!ADDRESS.test(name)) { bad.push(i + 1); return; }
    if (left.toLowerCase() === name && right !== null && !right.includes('=')) {
      if (/^none$/i.test(right)) { lines.set(name, null); return; }
      const m = AMOUNT.exec(right);
      if (m) { lines.set(name, microOf(m[1], m[2])); return; }
    }
    lines.set(name, 0); bad.push(i + 1);
  });
  for (const was of before) if (!lines.has(was)) lines.set(was, 0);
  return { lines, bad };
}

// What limitOf gives the meter while a file of limits is set and none of its lines are known: no read of it worked since
// the start (or since it was gone).
const LIMITS_UNKNOWN = Symbol('the file of limits could not be read');

// The limit of each person on the site's key a month, in micro-dollars, null for none: the line of the file of limits for
// their address (SITE_ANTHROPIC_LIMITS_FILE; file '' for none), else siteLimit (SITE_ANTHROPIC_LIMIT). statFile(f) and
// readFile(f): the disk (fs.statSync, fs.readFileSync). The file is looked at at most every everyMs, and read again only
// when its time, its size or its inode changed (an editor that saves by renaming gives a new inode). A file that is gone
// is no lines; one that cannot be read keeps the lines of the last read that worked, and while no lines of it are known
// (since the start, or since it was gone) everyone has the limit 0: a read that failed never lifts a limit. log gets
// line numbers and error codes, never the text of a line or an address: the file is a list of the people of the site.
// limitOf(email, ask): while no lines are known of a file that is set and cannot be read, it gives 0 (the owner's list of
// people reads that limit), or LIMITS_UNKNOWN when ask is LIMITS_UNKNOWN: the meter asks so, to say what is wrong instead
// of a limit reached.
function createLimits({ file = '', siteLimit = null, statFile, readFile, now, log = () => {}, everyMs = 5000 }) {
  let lines = new Map(), bad = [], readable = true, lookedAt = null, sig = null, there = null, refusedSaid = null, known = false, awaySince = null;
  const WHAT = 'the file of limits (SITE_ANTHROPIC_LIMITS_FILE)';
  const gone = () => {
    if (there !== false) log(`${WHAT} is not there: everyone has SITE_ANTHROPIC_LIMIT until it is`);
    there = false; lines = new Map(); bad = []; readable = true; sig = null; refusedSaid = null; known = false; awaySince = null;
  };
  // An editor that saves by renaming (vim does by default) leaves no file for a moment: the lines read before are kept
  // until it has been away for everyMs, and it is looked at again at each ask meanwhile, so that it is read the moment
  // it is back and no message goes by SITE_ANTHROPIC_LIMIT in between.
  const away = t => {
    if (awaySince === null || t < awaySince) awaySince = t;
    if (known && t - awaySince < everyMs) lookedAt = null; else gone();
  };
  const refused = e => {
    readable = false;
    const code = (e && (e.code || e.name)) || 'unknown error', said = `${code}:${known}`;
    if (refusedSaid !== said) { refusedSaid = said; log(`${WHAT} could not be read: ${code}; ${known ? 'the limits read before are kept' : 'until it can, everyone has the limit 0'}`); }
  };
  function look() {
    if (!file) return;
    const t = now();
    if (lookedAt !== null && t >= lookedAt && t - lookedAt < everyMs) return;      // a clock set back looks again
    lookedAt = t;
    let st;
    try { st = statFile(file); } catch (e) { if (e && e.code === 'ENOENT') away(t); else refused(e); return; }
    there = true; awaySince = null;
    const now_ = `${st.mtimeMs}:${st.size}:${st.ino}`;
    if (now_ === sig) return;
    let text;
    try { text = String(readFile(file)); } catch (e) { if (e && e.code === 'ENOENT') away(t); else refused(e); return; }
    ({ lines, bad } = parseLimits(text)); sig = now_; readable = true; refusedSaid = null; known = true;
    if (bad.length) {
      const list = bad.slice(0, 20).join(', ') + (bad.length > 20 ? ` and ${bad.length - 20} more` : '');
      log(`${WHAT}: line${bad.length === 1 ? '' : 's'} ${list} ${bad.length === 1 ? 'is' : 'are'} neither "address = dollars" nor "address = none"; an address on such a line has the limit 0 until it is put right`);
    }
  }
  return {
    // The limit of the account of this address: in lower case as the sign-in gives it, and never trimmed (an address
    // with a space around it is another account). One that looks like others (auth.js addressOf; no sign-in gives one
    // now, an account from before may hold one) has no line of its own (parseLimits), takes none of the plain address
    // it would be in lower case, and has the limit 0, as an address of a bad line.
    limitOf(email, ask) {
      try { look(); } catch {}
      if (file && !readable && !known) return ask === LIMITS_UNKNOWN ? LIMITS_UNKNOWN : 0;
      const key = addressOf(email);
      if (key === null && typeof email === 'string') return 0;
      return lines.has(key) ? lines.get(key) : siteLimit;
    },
    // For the owner's check of the server: whether a file is set, whether its last read worked, how many addresses it
    // names and how many of its lines are neither.
    info() { try { look(); } catch {} return { set: !!file, readable, lines: lines.size, bad: bad.length }; },
    // The numbers of the first 20 lines that are neither, for the same check: the owner wrote the file and finds them by it.
    badLines() { try { look(); } catch {} return bad.slice(0, 20); },
  };
}

/* ---------------- the meter ---------------- */
const MOST_AT_ONCE = 8;                        // a person's messages in flight at once while a limit applies
const UNKNOWN_LENGTH = 1e6;                    // what a message without a content-length holds from its start: a dollar
const TASK_OUT = 8000, TASK_SEARCHES = 5, TASK_FOUND = 100000;      // the most of a task's run: models.js max_tokens and max_uses, and what searches bring in
const STREAM = /^\s*text\/event-stream\s*(?:;|$)/i;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// Dollars as the words say them: two decimals, rounded down, so that at the limit it never reads as below it.
const dollars = micro => '$' + (Math.floor(Math.max(0, micro) / 1e4) / 100).toFixed(2);
// The next 1st of a month, 00:00 UTC, when a limit starts again; and how it is said: with the hour and its zone, as that
// is not midnight where the person is (at 00:30 on the 1st in Brussels it is 23:30 UTC on the last day of the month), and
// with no 'in 30 minutes', which the words would still say when the chat or the task's last run is read later.
const nextFirst = t => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };
const firstOf = t => `00:00 UTC on 1 ${MONTHS[new Date(nextFirst(t)).getUTCMonth()]}`;
const OVER = (spent, limit, t) => `You reached this month's spending limit for Claude on this site: ${dollars(spent)} of ${dollars(limit)}. It starts again at ${firstOf(t)}. To go on before then, add an Anthropic API key of your own in Settings.`;
const TASK_OVER = (spent, limit, t) => `This month's spending limit for Claude on this site is reached (${dollars(spent)} of ${dollars(limit)}). The task runs again from ${firstOf(t)}, or add an Anthropic API key of your own.`;
const BUSY = 'Too many answers from Claude at once through this site. Wait for one to finish, then try again.';
// What the person's other messages and tasks in flight hold is a guess at the most they may cost (a photo holds what text
// of its size would until its answer says what it used), so past the limit by that alone a message waits for them, as
// for busy, and a task is asked again a while later. No 'spend' in these words: the page takes a 429 that names
// spending for a limit that does not pass (chat/stream.js busyOf).
const HELD = "Your other answers from Claude through this site are still running and may use up the rest of this month's limit. Wait for one to finish, then try again.";
const TASK_HELD = "Other answers from Claude on this site were still running and may use up the rest of this month's limit, so the task did not ask.";
const UNREAD = 'The server could not read what you used of Claude this month just now. Try again in a moment.';
const TASK_UNREAD = 'The server could not read what was used of Claude this month just now.';
// While the file of limits cannot be read and none of its lines are known, everyone has the limit 0 (createLimits): a
// message and a task are told that, not that this month's limit is reached at $0.00, and the message is asked again soon.
const LIMITS_UNREAD = 'The server could not read the spending limits of Claude on this site just now. Try again in a moment.';
const TASK_LIMITS_UNREAD = 'The server could not read the spending limits of Claude on this site just now.';

// The meter of the road to Claude (claude-route.js) on a ledger. limitOf(email): the person's limit a month in
// micro-dollars, null for none (createLimits). begin(ctx, { length }) for every message (ctx as a route gets it, with
// email and account.dir; length: its content-length when the caller gave one) gives m. While a limit applies, m.refused
// is { status, type, message, headers } when the message may not go, and nothing reaches Anthropic: this month's cost
// is at or over the limit (429 monthly_limit_error), what the person's messages and tasks in flight hold takes it there
// or eight of their messages are in flight (429 rate_limit_error, which the page waits out), or the ledger cannot be
// read (503). Otherwise m is told as the message goes: m.sent(bytes) once all of it went to Anthropic,
// m.answer(status, contentType) when the answer began, m.piece(buf) for each piece of it, m.end(all) when the call is
// over however it ended (all: true when the answer came to its end). end adds what the answer used, once, and never
// throws. m.piece answers 'stop' when this piece of a stream takes the month past the limit, by what the streams in flight
// said they used (a guess never stops one), while more than one of the person's messages is in flight: the road cuts that
// stream off. endAll() ends what is in flight (the signal handler, before the ledger's flush). task(dir, email, ask) is
// the same for a scheduled task. While the file of limits cannot be read and none of its lines are known (limitOf gives
// LIMITS_UNKNOWN), a message gets 503 with LIMITS_UNREAD and retry-after 30, and a task the sentence TASK_LIMITS_UNREAD.
function createMeter({ ledger, limitOf = () => null, now }) {
  // Every message in flight; per account folder, its messages in flight; every scheduled task in flight.
  const open = new Set(), flying = new Map(), runs = new Set();
  const limitFor = email => { let l; try { l = limitOf(email, LIMITS_UNKNOWN); } catch { return null; } return l === LIMITS_UNKNOWN ? l : typeof l === 'number' && Number.isFinite(l) && l >= 0 ? l : null; };
  // What the person's messages and tasks in flight hold: each message what it may have cost so far, each task its most.
  const held = dir => { let sum = ledger.held(dir); for (const rec of flying.get(dir) || []) sum += rec.hold; return sum; };
  // What the person's streams in flight cost so far by what their answers said they used, without the guesses.
  const measured = dir => { let sum = 0; for (const rec of flying.get(dir) || []) if (rec.known) sum += rec.hold; return sum; };
  const refused = why => ({ refused: why, sent() {}, answer() {}, piece() {}, end() {} });
  // Why a message of the account in dir may not go now, or null. A message is not held against itself: one at $19.99 of
  // $20.00 goes. The month is over only when what was spent says so; what is held only makes it wait. Node runs one step
  // at a time, so no other request comes between this check and the message's hold.
  function refusal(dir, limit) {
    let spent; try { spent = ledger.spent(dir); } catch { return { status: 503, type: 'api_error', message: UNREAD, headers: {} }; }
    const t = now();
    if (spent >= limit) return { status: 429, type: 'monthly_limit_error', message: OVER(spent, limit, t), headers: { 'retry-after': String(Math.max(1, Math.ceil((nextFirst(t) - t) / 1000))) } };
    if (spent + held(dir) >= limit) return { status: 429, type: 'rate_limit_error', message: HELD, headers: { 'retry-after': '10' } };
    if ((flying.get(dir) || []).size >= MOST_AT_ONCE) return { status: 429, type: 'rate_limit_error', message: BUSY, headers: { 'retry-after': '10' } };
    return null;
  }
  function begin(ctx, { length } = {}) {
    const dir = ctx && ctx.account && ctx.account.dir, limit = dir ? limitFor(ctx.email) : null;
    if (limit === LIMITS_UNKNOWN) return refused({ status: 503, type: 'api_error', message: LIMITS_UNREAD, headers: { 'retry-after': '30' } });
    if (limit !== null) { const why = refusal(dir, limit); if (why) return refused(why); }
    // What the message holds from its start: its input at the most of the table, a token for every three bytes.
    const rec = { hold: Number.isFinite(length) && length >= 0 ? Math.ceil(length / 3) * TOP.input : UNKNOWN_LENGTH };
    let sentAt = null, sentBytes = 0, status = null, usage = null, streaming = false, ended = false, complete = false, came = 0;
    // What the message used: what its answer says (an answer that is not streamed only when all of it came: in one cut
    // off part way, what reads as the last usage of its tail may be one in its content, a tool's input, as its own comes
    // at its end). When that could not be read, a message that went whole to Anthropic and got a 2xx or no answer at all
    // is counted at the most of the table: its input as a token for every three bytes it sent, and its output as the
    // larger of what came and a token for every 20 ms since it went, as Anthropic may have made and billed the whole
    // answer (a connection that broke, a 504 after a silent wait, a caller who left). An error answer, and a message that
    // never went whole, cost nothing.
    function counted() {
      const r = usage ? usage.result() : null;
      if (r && r.read && (streaming || complete)) return { model: r.model, usage: r.usage };
      if (sentAt === null || (status !== null && !(status >= 200 && status <= 299))) return null;
      const shown = !r ? 0 : r.read ? Math.ceil(came / 3) : r.usage.out;
      const out = Math.min(MOST_OUT, Math.max(shown, Math.ceil(Math.max(0, now() - sentAt) / 20)));
      return { model: '?', usage: { in: Math.min(MOST_IN, Math.ceil(sentBytes / 3)), out } };
    }
    const m = {
      sent(bytes) { if (sentAt === null) { sentAt = now(); sentBytes = whole(bytes); } },
      answer(code, type) {
        if (status !== null) return;
        status = code; usage = createUsage(code, type, now);
        streaming = code >= 200 && code <= 299 && STREAM.test(typeof type === 'string' ? type : '');
      },
      piece(buf) {
        if (!usage || ended) return;
        came += buf.length;
        usage.piece(buf);
        if (limit === null) return;
        // A stream holds what it has cost so far once its message_start came (as an answer cut off now would be counted),
        // worked out again with each piece. Of an answer that is not streamed only its end tells: it holds its reserve,
        // and it is never cut off, as it is whole at Anthropic already and cutting it would save nothing.
        if (!streaming) return;
        const r = usage.result(); if (r.read) { rec.hold = costOf(keyOf(r.model), r.usage); rec.known = true; }
        const mine = flying.get(dir);
        if (!mine || mine.size < 2) return;              // the person's last message in flight goes on to its end
        let spent; try { spent = ledger.spent(dir); } catch { return; }
        // Only what the streams said they used cuts one off. A hold that is a guess (a message whose answer has not said
        // yet, an answer that is not streamed, a task's most) makes a new message wait but never stops a stream that
        // runs: the guess of a message that came after it would cut off the first, the first's retry the other, and so on.
        if (spent + measured(dir) >= limit) return 'stop';
      },
      end(all) {
        if (ended) return;
        ended = true; complete = all === true; open.delete(m);
        // In the same step: the hold goes and what was used takes its place.
        const mine = flying.get(dir); if (mine) { mine.delete(rec); if (!mine.size) flying.delete(dir); }
        try { const what = dir && counted(); if (what) ledger.add(dir, what); } catch {}      // a fault of the meter never reaches the road
      },
    };
    open.add(m);
    if (dir) { if (!flying.has(dir)) flying.set(dir, new Set()); flying.get(dir).add(rec); }
    return m;
  }
  // A scheduled task of the account in dir on the site's key (tasks.js mayUse). ask: { model, bytes (of its instructions
  // and question), web }. Gives the sentence the run fails with when a limit applies and this month's cost plus what the
  // person has in flight is at or over it (or the ledger, or a file of limits of which no line is known, cannot be read),
  // else { end(e) }. Until end it holds the most the run may cost: its instructions and question at a token for three
  // bytes, 8,000 tokens out and, with the web, 5 searches and 100,000 tokens of what they bring in, at the price of its
  // model (the most of the table for one it does not know).
  // end(e) lets it go; a run that ran into the clock of models.js (e.timedOut) adds that most to the ledger, as Anthropic
  // may have made and billed the whole answer. An answer is counted where it is spent (server.js spent). Past the limit
  // by what is in flight alone, it gives an Error with status 429 instead of the sentence: a failure that passes, so
  // that the run is asked again a while later (tasks.js passing), when what holds may be over.
  function task(dir, email, ask = {}) {
    const limit = limitFor(email), model = keyOf(ask.model), web = ask.web !== false;
    if (limit === LIMITS_UNKNOWN) return TASK_LIMITS_UNREAD;
    const most = { in: Math.min(MOST_IN, Math.ceil(whole(ask.bytes) / 3)) + (web ? TASK_FOUND : 0), out: TASK_OUT, searches: web ? TASK_SEARCHES : 0 };
    if (limit !== null) {
      let spent; try { spent = ledger.spent(dir); } catch { return TASK_UNREAD; }
      if (spent >= limit) return TASK_OVER(spent, limit, now());
      if (spent + held(dir) >= limit) return Object.assign(new Error(TASK_HELD), { status: 429 });
    }
    const release = ledger.reserve(dir, costOf(model, most));
    // ended(add) once: its hold goes, and add says whether its most is counted.
    const run = { ended(add) { if (!runs.delete(run)) return; release(); if (add) ledger.add(dir, { model, usage: most }); } };
    runs.add(run);
    return { end(e) { run.ended(!!(e && e.timedOut === true)); } };
  }
  // At a stop every message in flight is ended as cut off, and every task in flight is counted at its most, as Anthropic
  // may make and bill its answer after this process is gone (the signal handler, before the ledger's flush).
  function endAll() {
    for (const m of [...open]) m.end();
    for (const run of [...runs]) run.ended(true);
  }
  return { begin, task, held, endAll };
}

module.exports = { createLedger, createLimits, createMeter, FILE };
