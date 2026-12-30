'use strict';
// What each person spends on the site's key (lib/ledger.js): the ledger, a small file per account written at most every
// five seconds, and the meter, which follows one message on the road to Claude and adds what it cost when it ends.
// Everything runs on stand-ins: records in memory, a clock and timers that move only when told.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createLedger, createMeter } = require('../../lib/ledger');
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
  assert.equal(sum().n, 0); m.end(); m.end();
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
