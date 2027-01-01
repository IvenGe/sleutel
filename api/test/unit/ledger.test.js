'use strict';
// What each person spends on the site's key (lib/ledger.js): the ledger, a small file per account written at most every
// five seconds, and the meter, which follows one message on the road to Claude and adds what it cost when it ends.
// Everything runs on stand-ins: records in memory, a clock and timers that move only when told.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLedger, createMeter, createLimits } = require('../../lib/ledger');
const { costOf, TOP } = require('../../lib/prices');
const { fakeClock, fakeTimers, fakeFiles } = require('./fakes');

const DIR = '/data/users/0123456789abcdef0123456789abcdef', FILE = DIR + '/site-ledger.json';
const MONTH = '2026-01';      // the month of fakeClock's start, 15 January 2026
function setup({ files = fakeFiles(), clock = fakeClock(), keepMonths } = {}) {
  const timers = fakeTimers(clock), logs = [];
  const ledger = createLedger({ files, now: clock.now, later: timers.later, cancel: timers.cancel, log: (...a) => logs.push(a.map(String).join(' ')), keepMonths });
  return { files, clock, timers, logs, ledger, meter: createMeter({ ledger, now: clock.now }) };
}
const OPUS = { model: 'claude-opus-5-5', usage: { in: 1000, out: 200, cr: 5000, cw: 300 } };
const COST = costOf(OPUS.model, OPUS.usage);
const writes = files => files.log.filter(([what, f]) => what === 'write' && f === FILE).length;

test('an answer is in the month at once and on disk within five seconds, once', () => {
  const { files, timers, ledger } = setup();
  ledger.add(DIR, OPUS);
  assert.deepEqual(ledger.month(DIR), { cost: COST, n: 1, by: { 'claude-opus-5-5': { in: 1000, out: 200, cr: 5000, cw: 300, n: 1, cost: COST } } });
  assert.equal(writes(files), 0);
  timers.advance(4999); assert.equal(writes(files), 0);
  timers.advance(1); assert.equal(writes(files), 1);
  assert.deepEqual(files.disk.get(FILE), { v: 1, months: { [MONTH]: { cost: COST, n: 1, by: { 'claude-opus-5-5': { in: 1000, out: 200, cr: 5000, cw: 300, n: 1, cost: COST } } } } });
  timers.advance(60000); assert.equal(writes(files), 1);      // nothing new: nothing written
  assert.equal(timers.pending(), 0);
});

test('many answers in five seconds are one write', () => {
  const { files, timers, ledger } = setup();
  for (let i = 0; i < 50; i++) { ledger.add(DIR, OPUS); timers.advance(80); }
  assert.equal(writes(files), 0);
  timers.advance(1000); assert.equal(writes(files), 1);
  assert.equal(files.disk.get(FILE).months[MONTH].n, 50); assert.equal(files.disk.get(FILE).months[MONTH].cost, 50 * COST);
  ledger.add(DIR, OPUS); timers.advance(5000);
  assert.equal(writes(files), 2); assert.equal(files.disk.get(FILE).months[MONTH].n, 51);
  // Another person's answer is in a file of their own.
  ledger.add('/data/users/ffff', OPUS); timers.advance(5000);
  assert.equal(files.disk.get('/data/users/ffff/site-ledger.json').months[MONTH].n, 1); assert.equal(files.disk.get(FILE).months[MONTH].n, 51);
});

test('a write that fails is tried at the next flush and logged once a minute', () => {
  const { files, timers, logs, ledger } = setup(), write = files.writeJsonDurable;
  let full = true;
  files.writeJsonDurable = (f, v) => { if (full) throw Object.assign(new Error(`ENOSPC: no space left on device, open '${f}.1.2.tmp'`), { code: 'ENOSPC' }); write(f, v); };
  ledger.add(DIR, OPUS);
  timers.advance(5000);
  assert.equal(logs.length, 1); assert.match(logs[0], /0123456789abcdef0123456789abcdef/); assert.match(logs[0], /ENOSPC/);
  assert.doesNotMatch(logs[0], /\/data|site-ledger|@/);      // the folder's name and the code, never a path or an address
  for (let i = 0; i < 11; i++) timers.advance(5000);           // tried every five seconds, said once in the minute
  assert.equal(logs.length, 1);
  timers.advance(5000); assert.equal(logs.length, 2);
  assert.deepEqual(ledger.month(DIR).n, 1);                    // what came is kept in memory meanwhile
  full = false; ledger.add(DIR, OPUS); timers.advance(5000);
  assert.equal(files.disk.get(FILE).months[MONTH].n, 2); assert.equal(logs.length, 2);
  timers.advance(60000); assert.equal(writes(files), 1); assert.equal(timers.pending(), 0);
});

test('flush writes what waits at once (the signal)', () => {
  const { files, timers, ledger } = setup();
  ledger.add(DIR, OPUS);
  ledger.flush();
  assert.equal(writes(files), 1); assert.equal(files.disk.get(FILE).months[MONTH].n, 1);
  assert.equal(timers.pending(), 0);
  timers.advance(10000); assert.equal(writes(files), 1);
  ledger.flush(); assert.equal(writes(files), 1);              // nothing waits: nothing is written
});

test('a new ledger reads the file again: nothing is lost at a restart', () => {
  const first = setup();
  first.ledger.add(DIR, OPUS); first.ledger.add(DIR, { model: 'claude-haiku-5-5', usage: { in: 10, out: 5 } }); first.ledger.flush();
  const again = setup({ files: first.files });
  assert.deepEqual(again.ledger.month(DIR), first.ledger.month(DIR));
  again.ledger.add(DIR, OPUS); again.ledger.flush();
  assert.equal(again.files.disk.get(FILE).months[MONTH].n, 3);
  assert.equal(again.files.disk.get(FILE).months[MONTH].by['claude-opus-5-5'].n, 2);
});

test('the month is the UTC month of the moment it was added', () => {
  const clock = fakeClock(Date.UTC(2026, 11, 31, 23, 59, 59, 999)), { ledger, files } = setup({ clock });
  ledger.add(DIR, OPUS);
  clock.tick(1); ledger.add(DIR, OPUS); ledger.add(DIR, OPUS);
  assert.equal(ledger.month(DIR, Date.UTC(2026, 11, 1)).n, 1);
  assert.equal(ledger.month(DIR).n, 2);
  assert.equal(ledger.month(DIR, Date.UTC(2027, 0, 31, 23, 59, 59, 999)).n, 2);
  assert.deepEqual(ledger.month(DIR, Date.UTC(2026, 10, 30)), { cost: 0, n: 0, by: {} });
  ledger.flush();
  assert.deepEqual(Object.keys(files.disk.get(FILE).months).sort(), ['2026-12', '2027-01']);
});

test('a damaged file is set aside and counting starts again; a disk that refuses keeps what came until it reads', () => {
  // A file that is no JSON, as a crash of an older kind of write could leave: set aside under a name of its own.
  let s = setup(), read = s.files.readJsonIfThere;
  s.files.disk.set(FILE, 'what is left of a file');
  s.files.readJsonIfThere = f => { if (f === FILE && typeof s.files.disk.get(f) === 'string') throw new SyntaxError('Unexpected token w in JSON at position 0'); return read(f); };
  s.ledger.add(DIR, OPUS);
  assert.deepEqual(s.files.log.filter(([what]) => what === 'rename'), [['rename', FILE, FILE + '.broken-' + s.clock.now()]]);
  assert.equal(s.files.disk.get(FILE + '.broken-' + s.clock.now()), 'what is left of a file');
  assert.equal(s.ledger.month(DIR).n, 1); assert.equal(s.logs.length, 1); assert.doesNotMatch(s.logs[0], /\/data|@/);
  s.ledger.flush(); assert.equal(s.files.disk.get(FILE).months[MONTH].n, 1);
  // A file that holds no ledger is set aside the same way.
  for (const kept of [null, [], 5, { v: 1 }, { months: [] }]) {
    s = setup(); s.files.disk.set(FILE, kept);
    s.ledger.add(DIR, OPUS);
    assert.equal(s.files.log.filter(([what]) => what === 'rename').length, 1, JSON.stringify(kept)); assert.equal(s.ledger.month(DIR).n, 1);
  }
  // A disk that refuses the read for a while: what comes waits in memory, the month cannot be said, nothing is written over.
  s = setup(); read = s.files.readJsonIfThere;
  s.files.disk.set(FILE, { v: 1, months: { [MONTH]: { cost: 7000, n: 4, by: { 'claude-sonnet-5': { in: 10, out: 5, cr: 0, cw: 0, n: 4, cost: 7000 } } } } });
  let refuse = true;
  s.files.readJsonIfThere = f => { if (refuse) throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }); return read(f); };
  s.ledger.add(DIR, OPUS);
  assert.throws(() => s.ledger.month(DIR));
  s.timers.advance(5000); s.timers.advance(5000);
  assert.equal(writes(s.files), 0); assert.equal(s.files.log.filter(([what]) => what === 'rename').length, 0);
  refuse = false; s.timers.advance(5000);
  assert.deepEqual(s.ledger.month(DIR), { cost: 7000 + COST, n: 5, by: { 'claude-sonnet-5': { in: 10, out: 5, cr: 0, cw: 0, n: 4, cost: 7000 }, 'claude-opus-5-5': { in: 1000, out: 200, cr: 5000, cw: 300, n: 1, cost: COST } } });
  assert.equal(s.files.disk.get(FILE).months[MONTH].n, 5);
  // A month is read as numbers only: what is no count in a file counts nothing.
  s = setup(); s.files.disk.set(FILE, { v: 1, months: { [MONTH]: { cost: -3, n: 'x', by: { m: { in: 'a', out: 5, n: 1, cost: 1e400 } } }, 'not-a-month': { cost: 9 } } });
  assert.deepEqual(s.ledger.month(DIR), { cost: 0, n: 0, by: { m: { in: 0, out: 5, cr: 0, cw: 0, n: 1, cost: 0 } } });
});

test('the thirteen newest months are kept, also when the clock jumps a year ahead and back', () => {
  const { clock, files, ledger } = setup();
  const at = (y, m) => { clock.set(Date.UTC(y, m - 1, 15)); ledger.add(DIR, OPUS); ledger.flush(); };
  const months = () => Object.keys(files.disk.get(FILE).months).sort();
  for (let m = 1; m <= 15; m++) at(m <= 12 ? 2025 : 2026, ((m - 1) % 12) + 1);
  assert.deepEqual(months(), ['2025-03', '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03']);
  at(2027, 3);                                    // a clock a year ahead for a moment
  at(2026, 3);                                    // and right again
  assert.deepEqual(months(), ['2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2027-03']);
  assert.equal(ledger.month(DIR).n, 2);           // this month's count is whole
  at(2024, 3);                                    // a clock two years behind: the month being written stays, older than the rest
  assert.equal(months().length, 14); assert.ok(months().includes('2024-03'));
  assert.equal(ledger.month(DIR).n, 1);
});

test('a model named __proto__ or constructor is a row like any, and pollutes nothing', () => {
  const { files, ledger } = setup();
  for (const model of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) ledger.add(DIR, { model, usage: { in: 1, out: 1 } });
  ledger.add(DIR, { model: 'claude-opus-5-5 with a space', usage: { in: 1 } });      // what is no model id is a row of its own, '?'
  ledger.add(DIR, { model: 'x'.repeat(10000), usage: { in: 1 } });
  ledger.add(DIR, { model: undefined, usage: { in: 1 } });
  const by = ledger.month(DIR).by;
  assert.deepEqual(Object.keys(by).sort(), ['?', '__proto__', 'constructor', 'hasOwnProperty', 'toString', 'x'.repeat(100)].sort());
  assert.equal(by['?'].n, 2); assert.equal(by.__proto__.cost, TOP.input + TOP.output);
  assert.equal({}.n, undefined); assert.equal({}.cost, undefined); assert.equal(Object.prototype.in, undefined);
  ledger.flush();
  const again = setup({ files }).ledger.month(DIR);
  assert.deepEqual(again, ledger.month(DIR)); assert.ok(Object.hasOwn(again.by, '__proto__'));
  // A file whose months or rows are named so reads them as data, and "__proto__" is no month.
  const s = setup(); s.files.disk.set(FILE, JSON.parse(`{"v":1,"months":{"__proto__":{"cost":5,"n":1,"by":{}},"${MONTH}":{"cost":5,"n":1,"by":{"__proto__":{"in":1,"out":1,"cr":0,"cw":0,"n":1,"cost":5}}}}}`));
  assert.equal(s.ledger.month(DIR).by.__proto__.cost, 5); assert.equal({}.cost, undefined);
});

test('the ledger is its own file: spend.json is not touched', () => {
  const { files, ledger } = setup(), spend = { days: { '2026-01-15': { 'anthropic::claude-opus-5-5': { in: 1, out: 1, n: 1 } } }, siteDays: {} };
  files.disk.set(DIR + '/spend.json', spend);
  ledger.add(DIR, OPUS); ledger.flush();
  assert.deepEqual([...files.disk.keys()].sort(), [DIR + '/site-ledger.json', DIR + '/spend.json']);
  assert.deepEqual(files.disk.get(DIR + '/spend.json'), spend);
});

test('a write is durable: the ledger writes with writeJsonDurable', () => {
  const { files, ledger } = setup();
  files.writeJson = () => { throw new Error('the ledger must not be written without an fsync'); };
  ledger.add(DIR, OPUS); ledger.flush();
  assert.deepEqual(files.log, [['write', FILE]]);
});

test('endAll counts what came of the answers in flight before the flush', () => {
  const { files, clock, ledger, meter } = setup(), ctx = { email: 'ann@example.test', account: { dir: DIR } };
  // A stream that has begun, and a whole message that Anthropic has not answered yet.
  const a = meter.begin(ctx, { length: 900 }); a.sent(900); a.answer(200, 'text/event-stream');
  a.piece(Buffer.from('event: message_start\ndata: {"type":"message_start","message":{"model":"claude-sonnet-5-6","usage":{"input_tokens":5000,"output_tokens":1}}}\n\n'));
  const b = meter.begin(ctx, { length: 3000 }); b.sent(3000);
  clock.tick(2000);
  assert.equal(ledger.month(DIR).n, 0);
  meter.endAll(); ledger.flush();
  const by = files.disk.get(FILE).months[MONTH].by;
  assert.deepEqual(by['claude-sonnet-5-6'], { in: 5000, out: 100, cr: 0, cw: 0, n: 1, cost: costOf('claude-sonnet-5-6', { in: 5000, out: 100 }) });      // a token for every 20 ms
  assert.deepEqual(by['?'], { in: 1000, out: 100, cr: 0, cw: 0, n: 1, cost: 1000 * TOP.input + 100 * TOP.output });                                      // at the most of the table
  a.end(); b.end(); meter.endAll();
  assert.equal(ledger.month(DIR).n, 2);           // an answer is counted once
});

test('the meter counts an answer once, when it ends, and an answer whose usage could not be read by what went and how long it took', () => {
  const { clock, ledger, meter } = setup(), ctx = { email: 'ann@example.test', account: { dir: DIR } };
  const sum = () => ledger.month(DIR);
  // An answer that was read: what it says it used.
  let m = meter.begin(ctx, {}); m.sent(50); m.answer(200, 'application/json');
  m.piece(Buffer.from(JSON.stringify({ model: 'claude-haiku-5-5', usage: { input_tokens: 400, output_tokens: 30 } })));
  assert.equal(sum().n, 0); m.end(true); m.end(true);      // the road says whole when the answer came to its end
  assert.deepEqual(sum().by['claude-haiku-5-5'], { in: 400, out: 30, cr: 0, cw: 0, n: 1, cost: costOf('claude-haiku-5-5', { in: 400, out: 30 }) });
  // An error answer, and a message that never went whole: nothing.
  m = meter.begin(ctx, {}); m.sent(50); m.answer(529, 'application/json'); m.piece(Buffer.from('{"type":"error"}')); m.end();
  m = meter.begin(ctx, {}); clock.tick(60000); m.end();
  assert.equal(sum().n, 1);
  // Whole, answered 200, and no usage in what came: its bytes at a token for three, and its time or what came as output.
  m = meter.begin(ctx, {}); m.sent(301); m.answer(200, 'application/json'); clock.tick(1000); m.piece(Buffer.from('x'.repeat(3000))); m.end();
  assert.deepEqual(sum().by['?'], { in: 101, out: 1000, cr: 0, cw: 0, n: 1, cost: 101 * TOP.input + 1000 * TOP.output });
  // With no answer at all (a broken connection, a 504 after a silent wait): the time since it went.
  m = meter.begin(ctx, {}); m.sent(6e6); clock.tick(3600e3); m.end();
  assert.deepEqual(sum().by['?'].in, 101 + 1e6); assert.equal(sum().by['?'].out, 1000 + 128000);
  // A meter whose ledger throws never throws to the road.
  const broken = createMeter({ ledger: { add() { throw new Error('no'); }, reserve: () => () => {} }, now: clock.now });
  m = broken.begin(ctx, {}); m.sent(10); m.answer(200, 'text/event-stream'); m.piece(Buffer.from('event: message_start\n'));
  assert.doesNotThrow(() => m.end()); assert.doesNotThrow(() => broken.endAll());
});

test('what is reserved is held in memory until it is released, once, and is never written', () => {
  const { files, ledger } = setup();
  const a = ledger.reserve(DIR, 5000), b = ledger.reserve(DIR, 300);
  assert.equal(ledger.held(DIR), 5300); assert.equal(ledger.held('/data/users/other'), 0);
  a(); a();
  assert.equal(ledger.held(DIR), 300);
  b(); assert.equal(ledger.held(DIR), 0);
  ledger.flush(); assert.deepEqual(files.log, []); assert.deepEqual(ledger.month(DIR), { cost: 0, n: 0, by: {} });
});

/* ---------------- the monthly limit per person (SITE_ANTHROPIC_LIMIT and the file of limits) ---------------- */
// The file of limits as the API reads it, on a disk in memory: one 'address = dollars' or 'address = none' per line.
// write(text, { mtimeMs, ino }) saves it (an editor that renames gives a new inode); s.refuse makes a read fail.
const LIMITS = '/owner/limits';
function limitsOn(text, { siteLimit = 20e6 } = {}) {
  const clock = fakeClock(), logs = [], disk = new Map(), s = { reads: 0, stats: 0, refuse: null };
  const write = (t, { mtimeMs = clock.now(), ino = 7 } = {}) => disk.set(LIMITS, { text: t, mtimeMs, ino });
  if (text !== undefined) write(text);
  const gone = f => Object.assign(new Error(`ENOENT: no such file or directory, open '${f}'`), { code: 'ENOENT' });
  const limits = createLimits({ file: LIMITS, siteLimit, now: clock.now, log: (...a) => logs.push(a.map(String).join(' ')),
    statFile: f => { s.stats++; const x = disk.get(f); if (!x) throw gone(f); return { mtimeMs: x.mtimeMs, size: Buffer.byteLength(x.text), ino: x.ino }; },
    readFile: f => { s.reads++; if (s.refuse) throw Object.assign(new Error(`${s.refuse}: permission denied, open '${f}'`), { code: s.refuse }); const x = disk.get(f); if (!x) throw gone(f); return x.text; } });
  return { clock, logs, disk, s, write, limits };
}
const KEPT = ['# What each person may spend on Claude on this site a month, in dollars', '',
  'Owner@Example.Test = none', '  friend@example.test = 5  ', 'FRIEND@example.test = 7.50   # raised in December', 'this line names nobody',
  'typo@example.test = $5', 'twice@example.test = 5 = 6', 'other@example.test=3', 'bare@example.test'].join('\n');

test('a limits file gives each address its own limit, none for no limit, and is read again when it changes', () => {
  const { limits, logs, clock, s, write, disk } = limitsOn(KEPT);
  const of = list => list.map(limits.limitOf);
  // The last line of an address wins; a line whose amount is no amount gives its address 0 until it is put right, so that
  // a typo never lifts a limit; a line without an address is passed over; everyone else has SITE_ANTHROPIC_LIMIT.
  assert.deepEqual(of(['owner@example.test', 'friend@example.test', 'typo@example.test', 'twice@example.test', 'other@example.test', 'bare@example.test', 'nobody@example.test']),
    [null, 7.5e6, 0, 0, 3e6, 0, 20e6]);
  // The address asked is the account's, in lower case as the sign-in gives it, and never trimmed: another address is another account.
  assert.deepEqual(of(['Friend@Example.Test', ' friend@example.test', 'friend@example.test.', 'friend+1@example.test']), [7.5e6, 20e6, 20e6, 20e6]);
  assert.deepEqual(limits.info(), { set: true, readable: true, lines: 6, bad: 4 });
  // The lines that are neither are told by their numbers: never their text, nor an address.
  const said = logs.join('\n');
  assert.match(said, /\b6, 7, 8, 10\b/); assert.doesNotMatch(said, /@|names nobody|\$5/);
  // Read again at most every five seconds, and only when the file changed: its time, its size or its inode.
  const reads = s.reads;
  write(KEPT.replace('= 7.50', '= 9.00'), { mtimeMs: clock.now() + 1 });
  clock.tick(4999); assert.equal(limits.limitOf('friend@example.test'), 7.5e6); assert.equal(s.reads, reads);
  clock.tick(1); assert.equal(limits.limitOf('friend@example.test'), 9e6); assert.equal(s.reads, reads + 1);
  clock.tick(5000); limits.limitOf('friend@example.test'); assert.equal(s.reads, reads + 1, 'not changed: not read');
  const at = disk.get(LIMITS).mtimeMs;
  write(KEPT.replace('= 7.50', '= 4.00'), { mtimeMs: at, ino: 8 });                                   // saved by a rename, in the same millisecond
  clock.tick(5000); assert.equal(limits.limitOf('friend@example.test'), 4e6);
  write(KEPT.replace('= 7.50', '= 44.00'), { mtimeMs: at, ino: 8 });                                  // only its size tells
  clock.tick(5000); assert.equal(limits.limitOf('friend@example.test'), 44e6);
  // A file that cannot be read keeps the lines of the last read that worked, and says so.
  s.refuse = 'EACCES'; write(KEPT.replace('= 7.50', '= 1'), { mtimeMs: at + 5, ino: 8 });
  clock.tick(5000); assert.equal(limits.limitOf('friend@example.test'), 44e6); assert.equal(limits.limitOf('owner@example.test'), null);
  assert.deepEqual(limits.info(), { set: true, readable: false, lines: 6, bad: 4 });
  assert.match(logs.join('\n'), /EACCES/); assert.doesNotMatch(logs.join('\n'), /\/owner|@/);
  s.refuse = null; clock.tick(5000);
  assert.equal(limits.limitOf('friend@example.test'), 1e6); assert.equal(limits.info().readable, true);
  // A file that is gone is no lines: everyone has SITE_ANTHROPIC_LIMIT, the owner too, once it has been away for five
  // seconds (away for a moment, an editor that saves by renaming, it keeps its lines). It is told once.
  disk.delete(LIMITS); clock.tick(5000);
  const before = logs.length;
  assert.equal(limits.limitOf('friend@example.test'), 1e6, 'away for a moment');
  clock.tick(5000);
  assert.deepEqual(of(['friend@example.test', 'owner@example.test']), [20e6, 20e6]);
  assert.deepEqual(limits.info(), { set: true, readable: true, lines: 0, bad: 0 });
  clock.tick(5000); limits.limitOf('friend@example.test'); clock.tick(5000); limits.limitOf('friend@example.test');
  assert.equal(logs.length, before + 1);
  write('friend@example.test = 2'); clock.tick(5000);
  assert.equal(limits.limitOf('friend@example.test'), 2e6);
  // Without a file of limits everyone has SITE_ANTHROPIC_LIMIT, and no file is asked for.
  const stats = s.stats, plain = createLimits({ file: '', siteLimit: 7e6, now: clock.now, statFile: () => { throw new Error('no file to look at'); }, readFile: () => { throw new Error('no file to read'); } });
  assert.deepEqual([plain.limitOf('friend@example.test'), plain.info()], [7e6, { set: false, readable: true, lines: 0, bad: 0 }]);
  assert.equal(createLimits({ file: '', siteLimit: null, now: clock.now }).limitOf('friend@example.test'), null);
  assert.equal(s.stats, stats);
});

// A meter with a limit for everyone (limit, in micro-dollars), on the ledger of setup. spend(ledger, dollars) adds an
// answer of a model the table does not know, which costs the most of the table: ten micro-dollars a token of input.
const LIMIT = 20e6, ANN_CTX = { email: 'ann@example.test', account: { dir: DIR } }, BOB_CTX = { email: 'bob@example.test', account: { dir: '/data/users/b0b' } };
const spend = (ledger, dollars, dir = DIR) => ledger.add(dir, { model: 'x', usage: { in: Math.round(dollars * 1e5) } });
function limited({ limit = LIMIT, clock, files } = {}) {
  const s = setup({ clock, files }), asked = [];
  return { ...s, asked, meter: createMeter({ ledger: s.ledger, limitOf: email => { asked.push(email); return limit; }, now: s.clock.now }) };
}
// What is held for answers in flight is a guess at the most they cost: past the limit by that alone, a message waits and
// a task is asked again later, with these words.
const HELD = "Your other answers from Claude through this site are still running and may use up the rest of this month's limit. Wait for one to finish, then try again.";
const TASK_HELD = "Other answers from Claude on this site were still running and may use up the rest of this month's limit, so the task did not ask.";
const words = (spent, limit, month) => `You reached this month's spending limit for Claude on this site: ${spent} of ${limit}. It starts again at 00:00 UTC on 1 ${month}. To go on before then, add an Anthropic API key of your own in Settings.`;
const START_OPUS = Buffer.from('event: message_start\ndata: {"type":"message_start","message":{"model":"claude-opus-5-5","usage":{"input_tokens":1000,"output_tokens":1}}}\n\n');
const PING = Buffer.from('event: ping\ndata: {"type": "ping"}\n\n');
const stream = (meter, ctx = ANN_CTX) => { const m = meter.begin(ctx, { length: 300 }); m.sent(300); m.answer(200, 'text/event-stream'); m.piece(START_OPUS); return m; };

test('at or over the limit a message is refused before Anthropic, with the words, the amounts and the date of the next 1st, UTC', () => {
  const { ledger, meter, clock, asked } = limited();
  spend(ledger, 19.99);
  let m = meter.begin(ANN_CTX, { length: 100 });
  assert.equal(m.refused, undefined, 'at $19.99 of $20.00 it goes'); m.end();
  assert.deepEqual(asked, ['ann@example.test'], 'the limit is that of the address');
  spend(ledger, 0.01);
  m = meter.begin(ANN_CTX, { length: 100 });
  const firstOfFebruary = (Date.UTC(2026, 1, 1) - clock.now()) / 1000;
  assert.deepEqual(m.refused, { status: 429, type: 'monthly_limit_error', message: words('$20.00', '$20.00', 'February'), headers: { 'retry-after': String(firstOfFebruary) } });
  spend(ledger, 5.374);
  assert.equal(meter.begin(ANN_CTX, { length: 100 }).refused.message, words('$25.37', '$20.00', 'February'));
  assert.equal(ledger.month(DIR).n, 3, 'a refusal counts nothing');
  // Another person has a month of their own.
  assert.equal(meter.begin(BOB_CTX, { length: 100 }).refused, undefined);
  // On the last moment of December the next 1st is in January; and at midnight UTC the month starts again.
  const late = limited({ clock: fakeClock(Date.UTC(2026, 11, 31, 23, 59, 59, 500)) });
  spend(late.ledger, 20);
  assert.deepEqual(late.meter.begin(ANN_CTX, { length: 100 }).refused, { status: 429, type: 'monthly_limit_error', message: words('$20.00', '$20.00', 'January'), headers: { 'retry-after': '1' } });
  late.clock.set(Date.UTC(2027, 0, 1));
  assert.equal(late.meter.begin(ANN_CTX, { length: 100 }).refused, undefined);
  // A limit of $0: nothing goes, also at the start of the month.
  const none = limited({ limit: 0 });
  assert.equal(none.meter.begin(ANN_CTX, { length: 100 }).refused.message, words('$0.00', '$0.00', 'February'));
});

// The limit starts again at 00:00 UTC on the 1st, which is not midnight where the person is: at 23:30 UTC on 31 January
// it is already 00:30 on 1 February in Brussels, and still the evening of the 31st in New York. So the words give the
// hour and its zone, and the same whatever the clock of the person, also in a message read later.
test('the words of the limit give the hour it starts again, 00:00 UTC on the 1st, for a message and for a task', () => {
  const { ledger, meter } = limited({ clock: fakeClock(Date.UTC(2027, 0, 31, 23, 30)) });
  spend(ledger, 25);
  assert.deepEqual(meter.begin(ANN_CTX, { length: 100 }).refused, { status: 429, type: 'monthly_limit_error', headers: { 'retry-after': '1800' },
    message: "You reached this month's spending limit for Claude on this site: $25.00 of $20.00. It starts again at 00:00 UTC on 1 February. To go on before then, add an Anthropic API key of your own in Settings." });
  assert.equal(meter.task(DIR, 'ann@example.test', { model: 'claude-haiku-5-5', bytes: 30, web: false }),
    "This month's spending limit for Claude on this site is reached ($25.00 of $20.00). The task runs again from 00:00 UTC on 1 February, or add an Anthropic API key of your own.");
});

test('requests at once reserve what they may cost: twenty sent together near the limit do not all go', () => {
  const { ledger, meter } = limited();
  spend(ledger, 19.5);
  const twenty = Array.from({ length: 20 }, () => meter.begin(ANN_CTX, { length: 30000 }));      // a token for three bytes at the most of the table: $0.10 each
  assert.deepEqual(twenty.map(m => (m.refused ? m.refused.type : 'went')), [...Array(5).fill('went'), ...Array(15).fill('rate_limit_error')], 'what is held makes them wait');
  for (const m of twenty) if (!m.refused) m.end();
  assert.equal(meter.held(DIR), 0);
  // Without a content-length a message holds a dollar.
  const a = meter.begin(ANN_CTX, {});
  assert.equal(a.refused, undefined); assert.equal(meter.held(DIR), 1e6);
  assert.deepEqual(meter.begin(ANN_CTX, {}).refused.message, HELD);
  a.end();
  assert.equal(ledger.month(DIR).cost, 19.5e6, 'nothing of it went whole to Anthropic: nothing counted');
});

test('what a streaming answer has cost so far counts while it runs: a second message is refused once the first has used the rest', () => {
  const { ledger, meter, clock } = limited();
  spend(ledger, 19);
  const a = stream(meter);
  let b = meter.begin(ANN_CTX, { length: 300 });
  assert.equal(b.refused, undefined); b.end();
  clock.tick(1e6);                                       // a thousand seconds that show nothing: 50,000 tokens at one for 20 ms, $1 at Opus 5.5
  assert.equal(a.piece(PING), undefined, 'the one message in flight goes on');
  assert.equal(meter.held(DIR), costOf('claude-opus-5-5', { in: 1000, out: 50000 }));
  b = meter.begin(ANN_CTX, { length: 300 });
  assert.deepEqual([b.refused.type, b.refused.message], ['rate_limit_error', HELD], '$19.00 spent: it waits for the first');
  a.end();
  assert.equal(ledger.month(DIR).cost, 19e6 + costOf('claude-opus-5-5', { in: 1000, out: 50000 }));
  assert.equal(meter.held(DIR), 0);
});

test('with a limit, a ninth message at once gets 429 at once and an eighth goes; without a limit there is no such cap', () => {
  const { meter, ledger, clock } = limited();
  const eight = Array.from({ length: 8 }, () => meter.begin(ANN_CTX, { length: 3 }));
  assert.ok(eight.every(m => !m.refused));
  assert.deepEqual(meter.begin(ANN_CTX, { length: 3 }).refused, { status: 429, type: 'rate_limit_error', message: 'Too many answers from Claude at once through this site. Wait for one to finish, then try again.', headers: { 'retry-after': '10' } });
  assert.equal(meter.begin(BOB_CTX, { length: 3 }).refused, undefined, 'someone else is not held up by them');
  eight[0].end();
  const again = meter.begin(ANN_CTX, { length: 3 });
  assert.equal(again.refused, undefined);
  for (const m of [...eight.slice(1), again]) m.end();
  const free = createMeter({ ledger, limitOf: () => null, now: clock.now });
  assert.ok(Array.from({ length: 50 }, () => free.begin(ANN_CTX, { length: 3 })).every(m => !m.refused));
});

test('of several answers streaming past the limit, all but the last are told to stop', () => {
  const { ledger, meter, clock } = limited();
  spend(ledger, 19);
  const five = Array.from({ length: 5 }, () => stream(meter));
  clock.tick(5e5);                                       // 25,000 tokens each by the time: $0.50 at Opus 5.5
  const said = [];
  for (const m of five) { const r = m.piece(PING); said.push(r); if (r === 'stop') m.end(); }      // the road cuts a stream off when it is told to
  said.push(five[0].piece(PING));
  assert.deepEqual(said, [undefined, 'stop', 'stop', 'stop', 'stop', undefined], 'the last one in flight goes on to its end');
  five[0].end();
  const each = costOf('claude-opus-5-5', { in: 1000, out: 25000 });
  assert.deepEqual([ledger.month(DIR).n, ledger.month(DIR).cost], [6, 19e6 + 5 * each], 'what came of each is counted');
  assert.equal(meter.begin(ANN_CTX, { length: 3 }).refused.type, 'monthly_limit_error');
  // An answer that is not streamed is never cut off: it is whole at Anthropic already, and cutting it would save nothing.
  const more = limited(); spend(more.ledger, 19);
  const json = more.meter.begin(ANN_CTX, { length: 300 }); json.sent(300); json.answer(200, 'application/json');
  const s = stream(more.meter);
  more.clock.tick(1e6);
  assert.equal(s.piece(PING), 'stop');
  assert.equal(json.piece(Buffer.from('{"id":"msg_1","content":[')), undefined, 'past the limit with two in flight');
  s.end();
  assert.equal(json.piece(Buffer.from('{"type":"text","text":"Done."}],"model":"claude-opus-5-5","usage":{"input_tokens":10,"output_tokens":2}}')), undefined);
  json.end(true);
  assert.equal(more.ledger.month(DIR).by['claude-opus-5-5'].n, 2, 'both counted');
});

test('a reserve is released when its answer ends, cut off or failed, and the cost takes its place', () => {
  const { ledger, meter, clock } = limited();
  let m = meter.begin(ANN_CTX, { length: 3000 });
  assert.equal(meter.held(DIR), 10000);
  m.end(); m.end();
  assert.deepEqual([meter.held(DIR), ledger.month(DIR).cost], [0, 0], 'it never went whole: nothing');
  m = meter.begin(ANN_CTX, {}); m.sent(3000); m.answer(529, 'application/json'); m.piece(Buffer.from('{"type":"error"}')); m.end();
  assert.deepEqual([meter.held(DIR), ledger.month(DIR).cost], [0, 0], 'an error answer: nothing');
  m = stream(meter);
  assert.equal(meter.held(DIR), costOf('claude-opus-5-5', { in: 1000, out: 1 }));
  clock.tick(1000); m.piece(PING);
  assert.equal(meter.held(DIR), costOf('claude-opus-5-5', { in: 1000, out: 50 }));
  m.end();
  assert.deepEqual([meter.held(DIR), ledger.month(DIR).cost], [0, costOf('claude-opus-5-5', { in: 1000, out: 50 })]);
  m = meter.begin(ANN_CTX, { length: 300 }); m.sent(300); clock.tick(2000); m.end();      // went whole, and the connection broke before an answer
  assert.deepEqual([meter.held(DIR), ledger.month(DIR).by['?']], [0, { in: 100, out: 100, cr: 0, cw: 0, n: 1, cost: 100 * TOP.input + 100 * TOP.output }]);
  meter.begin(ANN_CTX, { length: 3000 }); meter.begin(ANN_CTX, { length: 3000 });
  meter.endAll();
  assert.equal(meter.held(DIR), 0);
});

test('without a limit nothing is refused and everything is counted', () => {
  const { ledger, clock } = setup(), meter = createMeter({ ledger, limitOf: () => null, now: clock.now });
  spend(ledger, 1000);
  const many = Array.from({ length: 20 }, () => meter.begin(ANN_CTX, { length: 3e6 }));
  assert.ok(many.every(m => !m.refused));
  for (const m of many) { m.sent(300); m.answer(200, 'text/event-stream'); assert.equal(m.piece(START_OPUS), undefined); m.end(); }
  assert.equal(ledger.month(DIR).n, 21);
  const plain = createMeter({ ledger, now: clock.now });      // no limits given at all: as before
  assert.equal(plain.begin(ANN_CTX, { length: 3e6 }).refused, undefined);
});

test('a ledger that cannot be read refuses with 503 only when a limit applies', () => {
  const files = fakeFiles();
  files.readJsonIfThere = () => { throw Object.assign(new Error('EIO: i/o error, open'), { code: 'EIO' }); };
  const { meter, ledger, clock } = limited({ files });
  assert.deepEqual(meter.begin(ANN_CTX, { length: 3 }).refused, { status: 503, type: 'api_error', message: 'The server could not read what you used of Claude this month just now. Try again in a moment.', headers: {} });
  assert.equal(meter.task(DIR, 'ann@example.test', { model: 'claude-sonnet-5', bytes: 30, web: false }), 'The server could not read what was used of Claude this month just now.');
  const free = createMeter({ ledger, limitOf: () => null, now: clock.now });
  const m = free.begin(ANN_CTX, { length: 3 });
  assert.equal(m.refused, undefined); m.end();
  assert.equal(typeof free.task(DIR, 'ann@example.test', { model: 'claude-sonnet-5', bytes: 30, web: false }).end, 'function');
});

const OVER_TASK = month => `This month's spending limit for Claude on this site is reached ($20.00 of $20.00). The task runs again from 00:00 UTC on 1 ${month}, or add an Anthropic API key of your own.`;
test('a task over the limit gets its own sentence', () => {
  const { ledger, meter, asked } = limited(), ask = { model: 'claude-haiku-5-5', bytes: 30, web: false };
  spend(ledger, 19.99);
  const t = meter.task(DIR, 'ann@example.test', ask);
  assert.equal(typeof t.end, 'function'); t.end(null);
  assert.deepEqual(asked, ['ann@example.test']);
  spend(ledger, 0.01);
  assert.equal(meter.task(DIR, 'ann@example.test', ask), OVER_TASK('February'));
  // A message in flight counts for a task as well.
  const other = limited(); spend(other.ledger, 19.99);
  const m = other.meter.begin(ANN_CTX, { length: 3000 });
  const waits = other.meter.task(DIR, 'ann@example.test', ask);
  assert.deepEqual([waits instanceof Error, waits.message, waits.status], [true, TASK_HELD, 429], '$19.99 spent and $0.01 held: asked again later');
  m.end();
});

test('a task holds the most its run may cost until its end, and a run that timed out adds it', () => {
  const { ledger, meter } = limited(), ask = { model: 'claude-sonnet-5', bytes: 3000, web: true };
  // Its instructions and question at a token for three bytes, 8,000 tokens out, and with the web 5 searches and
  // 100,000 tokens of what they bring in, at the price of its model.
  const most = costOf('claude-sonnet-5', { in: 1000 + 100000, out: 8000, searches: 5 }), plain = costOf('claude-sonnet-5', { in: 1000, out: 8000 });
  let t = meter.task(DIR, 'ann@example.test', ask);
  assert.equal(meter.held(DIR), most);
  t.end(null);
  assert.deepEqual([meter.held(DIR), ledger.month(DIR).n], [0, 0], 'an answer is counted where it is spent, not here');
  t = meter.task(DIR, 'ann@example.test', { ...ask, web: false });
  assert.equal(meter.held(DIR), plain);
  const late = Object.assign(new Error('The model took too long to answer.'), { timedOut: true });
  t.end(late); t.end(late);
  assert.equal(meter.held(DIR), 0);
  assert.deepEqual(ledger.month(DIR).by['claude-sonnet-5'], { in: 1000, out: 8000, cr: 0, cw: 0, n: 1, cost: plain }, 'a run that ran into the clock is not free, and is counted once');
  t = meter.task(DIR, 'ann@example.test', { model: 'claude-of-the-future', bytes: 3, web: false });
  assert.equal(meter.held(DIR), 1 * TOP.input + 8000 * TOP.output, 'a model the table does not know: the most of the table');
  t.end(Object.assign(new Error('Overloaded.'), { status: 529 }));
  assert.equal(ledger.month(DIR).n, 1, 'a run that failed otherwise adds nothing');
  // Thirty tasks pressed together near the limit: only those that fit go.
  const near = limited(); spend(near.ledger, 19);
  const each = costOf('claude-sonnet-5', { in: 1000 + 100000, out: 8000, searches: 5 });
  const thirty = Array.from({ length: 30 }, () => near.meter.task(DIR, 'ann@example.test', ask));
  assert.equal(each, 332000);
  assert.deepEqual(thirty.map(x => (x instanceof Error ? 'waits' : typeof x === 'string' ? 'refused' : 'went')), [...Array(4).fill('went'), ...Array(26).fill('waits')]);
});

/* ---------------- holds are guesses; answers cut off; a file of limits that cannot be read; a stop ---------------- */

test('what others in flight hold is a guess: past the limit by that alone a message waits (busy), and the month is over only when what was spent says so', () => {
  // A phone photo as base64 holds $8 at the most of the table until its answer says what it used (about 1,600 tokens).
  const photo = limited({ limit: 5e6 });
  const a = photo.meter.begin(ANN_CTX, { length: 2.4e6 });
  assert.equal(a.refused, undefined, 'a message is not held against itself');
  const b = photo.meter.begin(ANN_CTX, { length: 2.4e6 });
  assert.deepEqual(b.refused, { status: 429, type: 'rate_limit_error', message: HELD, headers: { 'retry-after': '10' } }, 'Compare with a photo, nothing spent: it waits');
  a.end();
  assert.equal(photo.meter.begin(ANN_CTX, { length: 2.4e6 }).refused, undefined, 'and goes once the other is over');
  // $16 spent and a long chat in flight: the next one waits too.
  const words16 = limited(); spend(words16.ledger, 16);
  words16.meter.begin(ANN_CTX, { length: 1.2e6 });
  assert.equal(words16.meter.begin(ANN_CTX, { length: 100 }).refused.type, 'rate_limit_error');
  // Over the limit by what was spent: the month's words, with what was spent (not what is held) as the amount.
  const over = limited(); spend(over.ledger, 19.9);
  const c = over.meter.begin(ANN_CTX, { length: 30000 });
  spend(over.ledger, 0.2);
  assert.deepEqual(over.meter.begin(ANN_CTX, { length: 100 }).refused.message, words('$20.10', '$20.00', 'February'));
  c.end();
  // A task waits as well: its run fails as a failure that passes (429), so that it is asked again five minutes later.
  const task = limited({ limit: 5e6 });
  task.meter.begin(ANN_CTX, { length: 2.4e6 });
  const t = task.meter.task(DIR, 'ann@example.test', { model: 'claude-haiku-5-5', bytes: 500, web: false });
  assert.ok(t instanceof Error, 'not the month\'s sentence: ' + t);
  assert.deepEqual([t.message, t.status], [TASK_HELD, 429]);
  spend(task.ledger, 5);
  assert.equal(task.meter.task(DIR, 'ann@example.test', { model: 'claude-haiku-5-5', bytes: 500, web: false }), OVER_TASK('February').replace('$20.00 of $20.00', '$5.00 of $5.00'));
});

test('a guess never cuts off a stream that runs: only what the answers in flight said they used does', () => {
  const startOf = (model, input) => Buffer.from(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { model, usage: { input_tokens: input, output_tokens: 1 } } })}\n\n`);
  // Compare in a long chat near a $5 limit, $3 spent: each message of 600 KB holds $2 at the most of the table until its
  // answer says what it used (200,000 tokens of Sonnet 5.6: $0.40).
  const { ledger, meter, clock } = limited({ limit: 5e6 });
  spend(ledger, 3);
  const a = meter.begin(ANN_CTX, { length: 6e5 });
  assert.equal(a.refused, undefined);
  assert.equal(meter.begin(ANN_CTX, { length: 6e5 }).refused.message, HELD, 'the second waits while the first is a guess');
  a.sent(6e5); a.answer(200, 'text/event-stream');
  assert.equal(a.piece(startOf('claude-sonnet-5-6', 200000)), undefined);
  const b = meter.begin(ANN_CTX, { length: 6e5 });
  assert.equal(b.refused, undefined, 'the page asks again and it goes');
  assert.equal(meter.held(DIR), costOf('claude-sonnet-5-6', { in: 200000, out: 1 }) + 2e6);
  assert.equal(a.piece(PING), undefined, 'the guess of the one that came after it does not cut the first off');
  // Once b's answer says what it used, what was really used decides: past the limit, the piece that takes it there stops.
  b.sent(6e5); b.answer(200, 'text/event-stream');
  assert.equal(b.piece(startOf('claude-sonnet-5-6', 200000)), undefined, '$3.80 of $5.00');
  clock.tick(1.3e6);                                     // 65,000 tokens of thought each, $0.65: $5.10 together
  assert.equal(b.piece(PING), undefined, 'a has not said so yet: $4.45');
  assert.equal(a.piece(PING), 'stop');
  a.end();
  assert.equal(b.piece(PING), undefined, 'the last one in flight goes on to its end');
  b.end();
  const each = costOf('claude-sonnet-5-6', { in: 200000, out: 65000 });
  assert.equal(ledger.month(DIR).by['claude-sonnet-5-6'].cost, 2 * each);
  // Nor do what answers that are not streamed hold and a task's most cut a stream off: a stream that used $1 of $5,
  // two whole answers that hold $3 and $1 of guesses, and a task that holds the most of its run.
  const more = limited({ limit: 5e6 });
  const s = more.meter.begin(ANN_CTX, { length: 300 }); s.sent(300); s.answer(200, 'text/event-stream');
  assert.equal(s.piece(startOf('claude-opus-5-5', 250000)), undefined);
  const json = [more.meter.begin(ANN_CTX, { length: 9e5 })];
  const t = more.meter.task(DIR, 'ann@example.test', { model: 'claude-opus-5-5', bytes: 3000, web: true });      // $0.61
  json.push(more.meter.begin(ANN_CTX, { length: 3e5 }));
  assert.ok(json.every(m => m.refused === undefined) && t && typeof t.end === 'function', 'each went while what was held left room');
  for (const m of json) { m.sent(1000); m.answer(200, 'application/json'); }
  assert.ok(more.meter.held(DIR) > 5e6, 'what is held is past the limit: ' + more.meter.held(DIR));
  assert.equal(s.piece(PING), undefined);
  for (const m of [...json, s]) m.end();
  t.end(null);
});

test('a whole answer that is not streamed is read by its usage only when all of it came: one cut off part way counts what went and came at the most of the table', () => {
  const { clock, ledger, meter } = setup(), ctx = { email: 'ann@example.test', account: { dir: DIR } };
  // A tool's input is JSON the model writes, also keys named usage; the answer's own usage comes at its end.
  const input = {}; for (let i = 0; i < 20; i++) { input['a' + i] = { usage: { input_tokens: 0, output_tokens: 0 } }; input['p' + i] = 'x'.repeat(4000); }
  const text = JSON.stringify({ model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'toolu_1', name: 'report', input }], usage: { input_tokens: 30000, output_tokens: 12000 } });
  const cut = Buffer.from(text.slice(0, Math.floor(text.length * 0.6)));
  let m = meter.begin(ctx, {}); m.sent(300); m.answer(200, 'application/json'); clock.tick(1000); m.piece(cut.subarray(0, 9000)); m.piece(cut.subarray(9000)); m.end();
  const out = Math.ceil(cut.length / 3);
  assert.ok(out > 50, 'more than a token for every 20 ms');
  assert.deepEqual(ledger.month(DIR).by['?'], { in: 100, out, cr: 0, cw: 0, n: 1, cost: 100 * TOP.input + out * TOP.output });
  assert.equal(ledger.month(DIR).by['claude-opus-5-5'], undefined);
  // The same answer whole: by its own usage.
  m = meter.begin(ctx, {}); m.sent(300); m.answer(200, 'application/json'); m.piece(Buffer.from(text)); m.end(true); m.end(true);
  assert.deepEqual(ledger.month(DIR).by['claude-opus-5-5'], { in: 30000, out: 12000, cr: 0, cw: 0, n: 1, cost: costOf('claude-opus-5-5', { in: 30000, out: 12000 }) });
  // A stream needs no end: its events say what it used as they come.
  m = meter.begin(ctx, {}); m.sent(300); m.answer(200, 'text/event-stream'); m.piece(START_OPUS); m.end();
  assert.equal(ledger.month(DIR).by['claude-opus-5-5'].n, 2);
});

test('a file of limits that cannot be read, and was not read since the start, gives everyone the limit 0 until it can be read', () => {
  for (const refuseStat of [false, true]) {
    const { limits, logs, clock, s } = limitsOn(KEPT, { siteLimit: null });
    s.refuse = 'EACCES';
    const x = refuseStat ? createLimits({ file: LIMITS, siteLimit: null, now: clock.now, log: (...a) => logs.push(a.map(String).join(' ')), statFile: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); }, readFile: () => '' }) : limits;
    assert.deepEqual(['friend@example.test', 'owner@example.test', 'nobody@example.test'].map(x.limitOf), [0, 0, 0], 'a read that failed never lifts a limit');
    assert.deepEqual(x.info(), { set: true, readable: false, lines: 0, bad: 0 });
    assert.match(logs.join('\n'), /EACCES.*limit 0/); assert.doesNotMatch(logs.join('\n'), /@|\/owner/);
    if (refuseStat) continue;
    s.refuse = null; clock.tick(5000);
    assert.deepEqual(['friend@example.test', 'owner@example.test', 'nobody@example.test'].map(limits.limitOf), [7.5e6, null, null]);
  }
  // A file that is not there at all is no file: everyone has SITE_ANTHROPIC_LIMIT, as before.
  const { limits } = limitsOn(undefined, { siteLimit: null });
  assert.equal(limits.limitOf('friend@example.test'), null);
});

test('a file of limits away for a moment (an editor that saves by renaming) keeps its limits until it has been away for five seconds', () => {
  const { limits, clock, s, write, disk, logs } = limitsOn(KEPT, { siteLimit: null });
  assert.equal(limits.limitOf('friend@example.test'), 7.5e6);
  clock.tick(5000); disk.delete(LIMITS);
  assert.equal(limits.limitOf('friend@example.test'), 7.5e6, 'kept while it is away');
  const stats = s.stats;
  clock.tick(1000); write(KEPT.replace('= 7.50', '= 9.00'), { ino: 8 });
  assert.equal(limits.limitOf('friend@example.test'), 9e6, 'looked at again at once, not five seconds later');
  assert.equal(s.stats, stats + 1);
  assert.equal(logs.filter(l => /not there/.test(l)).length, 0, 'nothing to tell');
  // Away for good: after five seconds everyone has SITE_ANTHROPIC_LIMIT, and it is told once.
  clock.tick(5000); disk.delete(LIMITS);
  assert.equal(limits.limitOf('friend@example.test'), 9e6);
  clock.tick(4999); assert.equal(limits.limitOf('friend@example.test'), 9e6);
  clock.tick(1); assert.equal(limits.limitOf('friend@example.test'), null);
  assert.equal(logs.filter(l => /not there/.test(l)).length, 1);
});

test('a scheduled task in flight when the API stops is counted at the most its run may cost, once', () => {
  const { ledger, meter } = limited(), ask = { model: 'claude-sonnet-5', bytes: 3000, web: true };
  const most = costOf('claude-sonnet-5', { in: 1000 + 100000, out: 8000, searches: 5 });
  const t = meter.task(DIR, 'ann@example.test', ask), done = meter.task(DIR, 'ann@example.test', ask);
  done.end(null);
  meter.endAll(); ledger.flush();
  assert.deepEqual(ledger.month(DIR).by['claude-sonnet-5'], { in: 101000, out: 8000, cr: 0, cw: 0, n: 1, cost: most }, 'Anthropic may make and bill its answer after the process is gone');
  assert.equal(meter.held(DIR), 0);
  t.end(Object.assign(new Error('The model took too long to answer.'), { timedOut: true })); meter.endAll();
  assert.equal(ledger.month(DIR).n, 1, 'counted once');
});

// A line whose address holds a character that looks like another (lib/auth.js addressOf) names nobody who can sign in:
// lower case would make U+212A KELVIN SIGN + ate@ kate@ and lift or lower kate's limit by a line that is not hers, and a
// fullwidth letter or a ligature is the plain address to NFKC. Such a line is bad: told by its number, its amount is
// nobody's, and the plain address keeps its own line. Without one, the address the server read such a line as before (in
// lower case: keeper@ for U+212A EEPER@) has the limit 0 until it is put right, as for any bad line, so that the update
// never lifts the limit of that person.
test('a line of the file of limits whose address looks like another is a bad line, and gives the plain address nothing', () => {
  const { limits, logs } = limitsOn(['kate@example.test = 5', '\u212Aate@example.test = none', 'ann@example.test = 3', '\uFF41nn@example.test = none', 'bob@example.test = 2',
    '\u212AEEPER@EXAMPLE.TEST = 0', '\uFB01ona@example.test = 9', '\u0130da@example.test = 1', 'Ren\u00E9e@Example.Test = 4'].join('\n'));
  assert.deepEqual(['kate@example.test', 'ann@example.test', 'bob@example.test', 'keeper@example.test', 'fiona@example.test', 'ida@example.test', 'i\u0307da@example.test', 'ren\u00E9e@example.test'].map(limits.limitOf),
    [5e6, 3e6, 2e6, 0, 20e6, 20e6, 0, 4e6]);
  assert.deepEqual(limits.info(), { set: true, readable: true, lines: 5, bad: 5 });
  assert.deepEqual(limits.badLines(), [2, 4, 6, 7, 8]);
  // Asked for such an address (no sign-in gives one now, an account from before may hold one), no line is its line: it is
  // not kate's, and it has the limit 0, as the address of a bad line; also without a file of limits.
  assert.deepEqual(['\u212Aate@example.test', '\uFF41nn@example.test'].map(limits.limitOf), [0, 0]);
  assert.deepEqual(['\u212Aate@example.test', 'kate@example.test'].map(createLimits({ file: '', siteLimit: null, now: () => 0 }).limitOf), [0, null]);
  assert.match(logs.join('\n'), /\b2, 4, 6, 7, 8\b/); assert.doesNotMatch(logs.join('\n'), /@/);
});

// A file of limits that is set and has not been readable since the start (or since it was gone) gives every address the
// limit 0, so that a read that failed never lifts a limit (createLimits). The meter then says what is wrong: a message
// gets 503 with words of its own and is asked again in 30 seconds, a task fails with words of its own and runs at its
// next time; neither is told it reached this month's limit ($0.00 of $0.00, and a wait of weeks). The owner's list
// still reads the limit 0. Once the file has been read, a read that fails keeps the limits read before, as always.
const UNREAD_LIMITS = 'The server could not read the spending limits of Claude on this site just now. Try again in a moment.';
const TASK_UNREAD_LIMITS = 'The server could not read the spending limits of Claude on this site just now.';
test('while a set file of limits could not be read since the start, a message gets 503 and a task its own words, never the words of a limit reached', () => {
  const ask = { model: 'claude-sonnet-5', bytes: 30, web: false };
  const friend = { email: 'friend@example.test', account: { dir: DIR } }, owner = { email: 'owner@example.test', account: { dir: '/data/users/0wner' } };
  for (const refuseStat of [false, true]) {
    const L = limitsOn(KEPT, { siteLimit: null }), { ledger } = setup({ clock: L.clock });
    L.s.refuse = 'EACCES';
    const limits = refuseStat ? createLimits({ file: LIMITS, siteLimit: null, now: L.clock.now, statFile: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); }, readFile: () => '' }) : L.limits;
    const meter = createMeter({ ledger, limitOf: limits.limitOf, now: L.clock.now });
    for (const ctx of [friend, owner, { email: 'nobody@example.test', account: { dir: DIR } }])
      assert.deepEqual(meter.begin(ctx, { length: 100 }).refused, { status: 503, type: 'api_error', message: UNREAD_LIMITS, headers: { 'retry-after': '30' } }, ctx.email);
    assert.equal(meter.task(DIR, 'friend@example.test', ask), TASK_UNREAD_LIMITS);
    assert.equal(meter.task(DIR, 'owner@example.test', ask), TASK_UNREAD_LIMITS);
    assert.deepEqual([ledger.month(DIR).n, meter.held(DIR)], [0, 0], 'a refusal counts and holds nothing');
    // The owner's list of people asks limitOf alone, and reads the limit 0 as before.
    assert.deepEqual(['friend@example.test', 'owner@example.test'].map(e => limits.limitOf(e)), [0, 0]);
    if (refuseStat) continue;
    // Readable again: the limits of the file count at once.
    L.s.refuse = null; L.clock.tick(5000);
    let m = meter.begin(friend, { length: 100 }); assert.equal(m.refused, undefined); m.end();
    m = meter.begin(owner, { length: 100 }); assert.equal(m.refused, undefined); m.end();
    // Read once, a read that fails keeps the limits read before: friend's $7.50 stands, and at it the month's words come.
    L.s.refuse = 'EACCES'; L.write(KEPT.replace('= 7.50', '= 1'), { mtimeMs: L.clock.now() + 1, ino: 9 }); L.clock.tick(5000);
    m = meter.begin(friend, { length: 100 }); assert.equal(m.refused, undefined); m.end();
    spend(ledger, 7.5);
    assert.deepEqual(meter.begin(friend, { length: 100 }).refused, { status: 429, type: 'monthly_limit_error', message: words('$7.50', '$7.50', 'February'), headers: { 'retry-after': String((Date.UTC(2026, 1, 1) - L.clock.now()) / 1000) } });
    assert.match(meter.task(DIR, 'friend@example.test', ask), /^This month's spending limit for Claude on this site is reached \(\$7\.50 of \$7\.50\)/);
    // Gone for good and then refused: no limits are known any more, and the words say so again.
    L.s.refuse = null; L.disk.delete(LIMITS); L.clock.tick(5000); limits.limitOf('friend@example.test'); L.clock.tick(5000);
    assert.equal(limits.limitOf('friend@example.test'), null, 'gone: SITE_ANTHROPIC_LIMIT, here none');
    L.write('friend@example.test = 2'); L.s.refuse = 'EACCES'; L.clock.tick(5000);
    assert.equal(meter.begin(friend, { length: 100 }).refused.message, UNREAD_LIMITS);
  }
  // Without a file of limits, nothing of this: everyone has SITE_ANTHROPIC_LIMIT, read from nowhere.
  const { ledger, clock } = setup(), plain = createLimits({ file: '', siteLimit: 0, now: clock.now });
  assert.equal(createMeter({ ledger, limitOf: plain.limitOf, now: clock.now }).begin(ANN_CTX, { length: 100 }).refused.type, 'monthly_limit_error');
});

// A capital outside A to Z (\u00C9, \u00C5, \u00DC in a domain) is refused at sign-in now, and its line is a bad one. On 5dbb3b2
// the server read such a line in lower case, as the line of ren\u00E9e@ or \u00E5sa@: that person keeps no amount of it, but has the
// limit 0 until the line is put right, never SITE_ANTHROPIC_LIMIT or no limit, which would lift what the owner wrote.
// Where the address has a line of its own, that line counts, wherever it is; a fullwidth line names nobody who signed
// in before either (its lower case is no plain address), and the look-alike itself has the limit 0.
test('a line with a capital outside A to Z or a look-alike gives the address it was read as before the limit 0, and lifts no limit', () => {
  for (const siteLimit of [null, 20e6]) {
    const { limits, logs } = limitsOn(['REN\u00C9E@example.test = 5', '\u00C5SA@example.test = none', 'kate@B\u00DCCHER.example = 2', '\u212Aeeper@example.test = 3',
      'kip@example.test = 6', '\u212Aip@example.test = 1', '\u212Ain@example.test = 1', 'kin@example.test = 4', '\uFF4Bit@example.test = 1'].join('\n'), { siteLimit });
    assert.deepEqual(['ren\u00E9e@example.test', '\u00E5sa@example.test', 'kate@b\u00FCcher.example', 'keeper@example.test', 'kip@example.test', 'kin@example.test', 'kit@example.test', '\uFF4Bit@example.test', 'other@example.test'].map(limits.limitOf),
      [0, 0, 0, 0, 6e6, 4e6, siteLimit, 0, siteLimit], String(siteLimit));
    assert.deepEqual(limits.badLines(), [1, 2, 3, 4, 6, 7, 9]);
    assert.match(logs.join('\n'), /limit 0 until it is put right/); assert.doesNotMatch(logs.join('\n'), /@/);
  }
});
