'use strict';
// The time maths of scheduled tasks (lib/schedule.js): the parts of a moment in a time zone, the moment of a
// clock time in a time zone, and when a task runs next.
const test = require('node:test');
const assert = require('node:assert/strict');
const { zoned, fromZoned, dayOf, zoneOf, sameSchedule, nextRun } = require('../../lib/schedule');

const utc = (y, mo, d, h = 0, mi = 0, s = 0) => Date.UTC(y, mo - 1, d, h, mi, s);
const iso = ms => (ms === null ? null : new Date(ms).toISOString());

test('zoned gives the clock time and the day of the week (Monday is 1) in a time zone', () => {
  assert.deepEqual(zoned(utc(2026, 1, 15, 12), 'Europe/Brussels'), { y: 2026, mo: 1, d: 15, h: 13, mi: 0, wd: 4 });      // a Thursday, winter time
  assert.deepEqual(zoned(utc(2026, 7, 5, 22, 30), 'Europe/Brussels'), { y: 2026, mo: 7, d: 6, h: 0, mi: 30, wd: 1 });   // past midnight there: Monday
  assert.deepEqual(zoned(utc(2026, 1, 18, 4, 59), 'America/New_York'), { y: 2026, mo: 1, d: 17, h: 23, mi: 59, wd: 6 });
  assert.deepEqual(zoned(utc(2026, 1, 18, 12), 'Asia/Kolkata'), { y: 2026, mo: 1, d: 18, h: 17, mi: 30, wd: 7 });
});

test('fromZoned gives the moment of a clock time, in winter and in summer time', () => {
  assert.equal(iso(fromZoned(2026, 1, 15, 8, 0, 'Europe/Brussels')), '2026-01-15T07:00:00.000Z');
  assert.equal(iso(fromZoned(2026, 7, 15, 8, 0, 'Europe/Brussels')), '2026-07-15T06:00:00.000Z');
  assert.equal(iso(fromZoned(2026, 3, 29, 8, 0, 'Europe/Brussels')), '2026-03-29T06:00:00.000Z');    // the day the clocks go forward
  assert.equal(iso(fromZoned(2026, 10, 25, 8, 0, 'Europe/Brussels')), '2026-10-25T07:00:00.000Z');   // the day they go back
  assert.equal(iso(fromZoned(2026, 1, 15, 8, 0, 'America/New_York')), '2026-01-15T13:00:00.000Z');
  assert.equal(iso(fromZoned(2026, 1, 15, 8, 0, 'UTC')), '2026-01-15T08:00:00.000Z');
});

test('zoned and fromZoned undo each other', () => {
  for (const tz of ['Europe/Brussels', 'America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Auckland']) {
    for (const t of [utc(2026, 1, 15, 12, 7), utc(2026, 6, 30, 23, 59), utc(2026, 12, 31, 23, 30)]) {
      const z = zoned(t, tz);
      assert.equal(fromZoned(z.y, z.mo, z.d, z.h, z.mi, tz), t, `${tz} ${iso(t)}`);
    }
  }
});

test('a daily task runs at its time today when that is still to come, otherwise tomorrow', () => {
  const task = { time: '08:00', repeat: 'daily', tz: 'Europe/Brussels' };
  assert.equal(iso(nextRun(task, utc(2026, 1, 15, 5))), '2026-01-15T07:00:00.000Z');
  assert.equal(iso(nextRun(task, utc(2026, 1, 15, 12))), '2026-01-16T07:00:00.000Z');
  assert.equal(iso(nextRun(task, utc(2026, 1, 15, 7))), '2026-01-16T07:00:00.000Z');      // exactly at the time: the next day
  assert.equal(iso(nextRun(task, utc(2026, 1, 15, 6, 59, 59))), '2026-01-15T07:00:00.000Z');
});

test('a daily task keeps its clock time when summer time starts and ends', () => {
  const task = { time: '08:00', repeat: 'daily', tz: 'Europe/Brussels' };
  assert.equal(iso(nextRun(task, utc(2026, 3, 28, 8))), '2026-03-29T06:00:00.000Z');
  assert.equal(iso(nextRun(task, utc(2026, 10, 24, 8))), '2026-10-25T07:00:00.000Z');
});

test('a task with nothing filled in runs daily at 08:00 in Brussels', () => {
  assert.equal(iso(nextRun({}, utc(2026, 1, 15, 12))), '2026-01-16T07:00:00.000Z');
  assert.equal(iso(nextRun({ repeat: 'once' }, utc(2026, 1, 15, 12))), '2026-01-16T07:00:00.000Z');
});

test('weekdays, weekend and chosen days skip the other days', () => {
  const friday = utc(2026, 1, 16, 12), monday = utc(2026, 1, 12, 12), thursday = utc(2026, 1, 15, 12);
  assert.equal(iso(nextRun({ time: '08:00', repeat: 'weekdays' }, friday)), '2026-01-19T07:00:00.000Z');      // Monday
  assert.equal(iso(nextRun({ time: '08:00', repeat: 'weekend' }, monday)), '2026-01-17T07:00:00.000Z');       // Saturday
  assert.equal(iso(nextRun({ time: '08:00', repeat: 'weekly', days: [3] }, thursday)), '2026-01-21T07:00:00.000Z');      // Wednesday
  assert.equal(iso(nextRun({ time: '08:00', repeat: 'weekly', days: [7, 2] }, thursday)), '2026-01-18T07:00:00.000Z');   // Sunday comes first
  assert.equal(iso(nextRun({ time: '08:00', repeat: 'weekly', days: [] }, thursday)), '2026-01-16T07:00:00.000Z');       // no day chosen: every day
});

test('the day of the week is the day in the time zone of the task, not in UTC', () => {
  // 23:30 on Sunday in Auckland is still Sunday morning in UTC
  const task = { time: '23:30', repeat: 'weekly', days: [7], tz: 'Pacific/Auckland' };
  const t = nextRun(task, utc(2026, 1, 15, 12));
  assert.deepEqual(zoned(t, 'Pacific/Auckland'), { y: 2026, mo: 1, d: 18, h: 23, mi: 30, wd: 7 });
});

test('days that are no days of the week are passed over; a task with none left runs every day', () => {
  const thursday = utc(2026, 1, 15, 12);
  assert.equal(iso(nextRun({ time: '08:00', repeat: 'weekly', days: [9, 3] }, thursday)), '2026-01-21T07:00:00.000Z');       // Wednesday is the one day that counts
  for (const days of [[9], [1.5], ['3'], [0, 8, -1], 'monday', null]) assert.equal(iso(nextRun({ time: '08:00', repeat: 'weekly', days }, thursday)), '2026-01-16T07:00:00.000Z', JSON.stringify(days));
});

test('a task that was stored with a time or a time zone that makes no sense still gets a next run', () => {
  const thursday = utc(2026, 1, 15, 12);
  assert.equal(iso(nextRun({ time: '25:61', repeat: 'daily' }, thursday)), '2026-01-16T01:01:00.000Z');       // as it always ran: 02:01 the day after, in Brussels
  assert.equal(iso(nextRun({ time: 'eight', repeat: 'daily' }, thursday)), '2026-01-15T23:00:00.000Z');       // no time at all: midnight
  assert.equal(iso(nextRun({ time: '08:61', repeat: 'hourly' }, thursday)), '2026-01-15T12:01:00.000Z');
  for (const tz of ['Mars/Olympus', '', 12, null, undefined]) assert.equal(iso(nextRun({ time: '08:00', tz }, thursday)), '2026-01-16T07:00:00.000Z', String(tz));      // planned in Brussels time
});

test('in the last hour before the clocks go forward, the day after is not skipped', () => {
  const eve = utc(2026, 3, 28, 22, 30, 1);      // Saturday 23:30 in Brussels; the Sunday that follows has 23 hours
  assert.equal(iso(nextRun({ time: '12:00', repeat: 'daily', tz: 'Europe/Brussels' }, eve)), '2026-03-29T10:00:00.000Z');
  assert.equal(iso(nextRun({ time: '23:45', repeat: 'weekly', days: [7], tz: 'Europe/Brussels' }, eve)), '2026-03-29T21:45:00.000Z');
  assert.equal(iso(nextRun({ time: '09:00', repeat: 'weekend', tz: 'Europe/Brussels' }, eve)), '2026-03-29T07:00:00.000Z');
  const back = utc(2026, 10, 24, 21, 30);       // and the evening before the day of 25 hours
  assert.equal(iso(nextRun({ time: '12:00', repeat: 'daily', tz: 'Europe/Brussels' }, back)), '2026-10-25T11:00:00.000Z');
});

// The night the clocks go forward skips a part of the night: a task at a clock time in it runs as late after the jump,
// on either side of UTC (Brussels and London are ahead or at it, New York behind it), never before it. A time that the
// night they go back has twice runs once, the second time, as before.
test('a clock time the clocks skip runs as late after the jump, never an hour early', () => {
  assert.equal(iso(fromZoned(2027, 3, 28, 2, 30, 'Europe/Brussels')), '2027-03-28T01:30:00.000Z');      // 03:30 summer time
  assert.equal(iso(fromZoned(2027, 3, 28, 2, 0, 'Europe/Brussels')), '2027-03-28T01:00:00.000Z');       // 03:00
  assert.equal(iso(fromZoned(2027, 3, 28, 1, 30, 'Europe/London')), '2027-03-28T01:30:00.000Z');        // 02:30
  assert.equal(iso(fromZoned(2027, 3, 14, 2, 30, 'America/New_York')), '2027-03-14T07:30:00.000Z');     // 03:30
  assert.equal(iso(fromZoned(2027, 10, 31, 2, 30, 'Europe/Brussels')), '2027-10-31T01:30:00.000Z');     // the second 02:30
  // Every minute the clocks skip, in zones that jump by an hour and by half an hour (Lord Howe): as late after the jump.
  for (const [tz, mo, d, from, to, jump] of [['Europe/Brussels', 3, 28, 120, 180, 60], ['Europe/London', 3, 28, 60, 120, 60], ['America/New_York', 3, 14, 120, 180, 60],
    ['Pacific/Auckland', 9, 26, 120, 180, 60], ['Australia/Lord_Howe', 10, 3, 120, 150, 30]]) {
    for (let m = from; m < to; m++) {
      const z = zoned(fromZoned(2027, mo, d, Math.floor(m / 60), m % 60, tz), tz);
      assert.deepEqual([z.mo, z.d, z.h * 60 + z.mi], [mo, d, m + jump], `${tz} ${Math.floor(m / 60)}:${m % 60}`);
    }
  }
  // A daily task at 02:30 in Brussels, asked on the Saturday: Sunday at 03:30, then Monday at 02:30 again.
  const task = { time: '02:30', repeat: 'daily', tz: 'Europe/Brussels' }, sunday = nextRun(task, utc(2027, 3, 27, 12));
  assert.equal(iso(sunday), '2027-03-28T01:30:00.000Z');
  assert.equal(iso(nextRun(task, sunday)), '2027-03-29T00:30:00.000Z');
  assert.equal(iso(nextRun({ ...task, repeat: 'weekly', days: [7] }, utc(2027, 3, 22, 12))), '2027-03-28T01:30:00.000Z');
  assert.equal(iso(nextRun({ ...task, repeat: 'once' }, utc(2027, 3, 27, 12))), '2027-03-28T01:30:00.000Z');
});

// IMPROVE4 (c3): a clock time that the night the clocks go back has twice is the second one in every time zone, behind
// UTC as well as ahead of it (zones behind UTC used to get the first), and in a zone whose clocks go back half an hour
// (Lord Howe). So a daily task at 01:30 in New York that night runs at 01:30 winter time, as one at 02:30 in Brussels
// does. A time the clocks skip, and every other time, are as before.
test('a clock time the clocks have twice is the second one, in zones behind UTC and ahead of it', () => {
  assert.equal(iso(fromZoned(2027, 11, 7, 1, 30, 'America/New_York')), '2027-11-07T06:30:00.000Z');    // 01:30 EST, not 01:30 EDT (05:30Z)
  assert.equal(iso(fromZoned(2027, 11, 7, 1, 0, 'America/New_York')), '2027-11-07T06:00:00.000Z');
  assert.equal(iso(fromZoned(2027, 10, 31, 2, 30, 'Europe/Brussels')), '2027-10-31T01:30:00.000Z');     // as before
  assert.equal(iso(fromZoned(2027, 4, 3, 23, 30, 'America/Santiago')), '2027-04-04T03:30:00.000Z');     // 23:30 at -04, not at -03
  assert.equal(iso(fromZoned(2027, 11, 7, 1, 30, 'America/St_Johns')), '2027-11-07T05:00:00.000Z');     // 01:30 NST, not NDT (04:00Z)
  assert.equal(iso(fromZoned(2027, 4, 4, 1, 30, 'Australia/Lord_Howe')), '2027-04-03T15:00:00.000Z');   // half an hour back: the later 01:30
  assert.equal(iso(fromZoned(2027, 4, 4, 1, 45, 'Australia/Lord_Howe')), '2027-04-03T15:15:00.000Z');
  // Every minute the clocks have twice, in those zones: the second of the two.
  for (const [tz, y, mo, d, from, to, back] of [['America/New_York', 2027, 11, 7, 60, 120, 60], ['America/Santiago', 2027, 4, 3, 1380, 1440, 60], ['America/St_Johns', 2027, 11, 7, 60, 120, 60],
    ['Europe/Brussels', 2027, 10, 31, 120, 180, 60], ['Australia/Lord_Howe', 2027, 4, 4, 90, 120, 30]]) {
    for (let m = from; m < to; m++) {
      const t = fromZoned(y, mo, d, Math.floor(m / 60), m % 60, tz), z = zoned(t, tz), before = zoned(t - back * 60000, tz);
      assert.deepEqual([z.mo, z.d, z.h * 60 + z.mi], [mo, d, m], `${tz} ${Math.floor(m / 60)}:${m % 60}`);
      assert.deepEqual([before.mo, before.d, before.h * 60 + before.mi], [mo, d, m], `${tz} ${Math.floor(m / 60)}:${m % 60} is the second of the two`);
    }
  }
  // Around that night, the times before and after, and a time the clocks skip, are as before.
  assert.equal(iso(fromZoned(2027, 11, 7, 0, 30, 'America/New_York')), '2027-11-07T04:30:00.000Z');
  assert.equal(iso(fromZoned(2027, 11, 7, 2, 0, 'America/New_York')), '2027-11-07T07:00:00.000Z');
  assert.equal(iso(fromZoned(2027, 11, 7, 3, 0, 'America/New_York')), '2027-11-07T08:00:00.000Z');
  assert.equal(iso(fromZoned(2027, 3, 14, 2, 30, 'America/New_York')), '2027-03-14T07:30:00.000Z');
  assert.equal(iso(fromZoned(2027, 6, 1, 1, 30, 'America/New_York')), '2027-06-01T05:30:00.000Z');
  // A daily task at 01:30 in New York runs once that night, at 01:30 winter time, and the next day at 01:30 again.
  const task = { time: '01:30', repeat: 'daily', tz: 'America/New_York' }, night = nextRun(task, utc(2027, 11, 6, 12));
  assert.equal(iso(night), '2027-11-07T06:30:00.000Z');
  assert.equal(iso(nextRun(task, night)), '2027-11-08T06:30:00.000Z');
});

test('whatever the moment asked about, a daily task runs today when its time is still to come and otherwise tomorrow, on the calendar of its time zone', () => {
  // Every half hour of the weeks around both changes of the clock, in zones that change by an hour, by half an hour, and not at all.
  for (const tz of ['Europe/Brussels', 'America/New_York', 'Australia/Lord_Howe', 'Pacific/Auckland', 'Asia/Kolkata']) {
    for (const start of [utc(2026, 3, 1), utc(2026, 3, 22), utc(2026, 4, 1), utc(2026, 9, 20), utc(2026, 10, 20), utc(2026, 10, 30)]) {
      for (let k = 0; k < 14 * 48; k++) {
        const after = start + k * 1800e3 + 1000, z = zoned(after, tz), t = nextRun({ time: '12:00', repeat: 'daily', tz }, after), day = new Date(Date.UTC(z.y, z.mo - 1, z.d + (z.h < 12 ? 0 : 1)));
        assert.equal(dayOf(t, tz), day.toISOString().slice(0, 10), `${tz} after ${iso(after)} gave ${iso(t)}`); assert.equal(zoned(t, tz).h, 12); assert.ok(t > after);
      }
    }
  }
});

test('zoneOf gives the time zone of a task, and Brussels for one that names none or one that does not exist', () => {
  assert.equal(zoneOf({ tz: 'Asia/Tokyo' }), 'Asia/Tokyo'); assert.equal(zoneOf({ tz: 'UTC' }), 'UTC');
  for (const tz of ['Mars/Olympus', '', 12, null, undefined, ['Asia/Tokyo']]) assert.equal(zoneOf({ tz }), 'Europe/Brussels', String(tz));
});

test('dayOf gives the calendar day of a moment in a time zone', () => {
  assert.equal(dayOf(utc(2026, 3, 27, 10, 15), 'Europe/Brussels'), '2026-03-27');
  assert.equal(dayOf(utc(2026, 3, 27, 10, 15), 'Pacific/Kiritimati'), '2026-03-28');       // already tomorrow there
  assert.equal(dayOf(utc(2026, 1, 1, 3), 'America/New_York'), '2025-12-31');
});

test('an hourly task runs every hour at the minute of its time', () => {
  const task = { time: '08:20', repeat: 'hourly' };
  assert.equal(iso(nextRun(task, utc(2026, 1, 15, 12, 5, 30))), '2026-01-15T12:20:00.000Z');
  assert.equal(iso(nextRun(task, utc(2026, 1, 15, 12, 20))), '2026-01-15T13:20:00.000Z');
  assert.equal(iso(nextRun(task, utc(2026, 1, 15, 23, 45))), '2026-01-16T00:20:00.000Z');
  assert.equal(iso(nextRun({ repeat: 'hourly' }, utc(2026, 1, 15, 12, 5))), '2026-01-15T13:00:00.000Z');
});

test('an hourly task runs at its minute on the clock of its own time zone, also where that is half an hour or three quarters off', () => {
  // In India (UTC+5:30) "every hour at :00" is :30 in UTC.
  const t = nextRun({ time: '08:00', repeat: 'hourly', tz: 'Asia/Kolkata' }, utc(2026, 1, 15, 12, 5));
  assert.equal(iso(t), '2026-01-15T12:30:00.000Z'); assert.equal(zoned(t, 'Asia/Kolkata').mi, 0);
  assert.equal(iso(nextRun({ time: '08:15', repeat: 'hourly', tz: 'Asia/Kolkata' }, utc(2026, 3, 27, 10, 15, 30))), '2026-03-27T10:45:00.000Z');      // 15:45 there: the next :15 is half an hour away
  assert.equal(iso(nextRun({ time: '08:15', repeat: 'hourly', tz: 'Asia/Kathmandu' }, utc(2026, 3, 27, 10, 15, 30))), '2026-03-27T10:30:00.000Z');    // UTC+5:45
  for (const tz of ['Asia/Kolkata', 'Asia/Kathmandu', 'Australia/Lord_Howe', 'Europe/Brussels', 'America/St_Johns']) {
    for (let k = 0, after = utc(2026, 4, 4, 12); k < 200; k++) {      // across the night Lord Howe moves its clock by half an hour
      const next = nextRun({ time: '08:20', repeat: 'hourly', tz }, after);
      assert.equal(zoned(next, tz).mi, 20, tz); assert.ok(next > after && next - after <= 3600e3 + 1800e3, `${tz} after ${iso(after)} gave ${iso(next)}`);
      after = k % 2 ? next : next + 7 * 60e3 + 13e3;
    }
  }
});

test('the next run is always later than the moment asked about', () => {
  const tasks = [{ time: '00:00' }, { time: '23:59', repeat: 'weekdays' }, { time: '12:30', repeat: 'weekend', tz: 'America/New_York' }, { time: '07:07', repeat: 'hourly' }, { time: '07:07', repeat: 'hourly', tz: 'Asia/Kolkata' },
    { time: '02:30', repeat: 'weekly', days: [7], tz: 'Europe/Brussels' }, { time: '25:61' }, { time: '12:00', days: [1.5] }];
  for (const task of tasks) for (let k = 0; k < 400; k++) {
    const after = utc(2026, 1, 1) + k * 23 * 3600e3 + k * 61e3, t = nextRun(task, after);
    assert.ok(t > after && t - after <= 8 * 86400e3, `${JSON.stringify(task)} after ${iso(after)} gave ${iso(t)}`);
  }
});

test('sameSchedule: two ways of writing the same schedule are the same, a change of time, day, repeat or time zone is not', () => {
  // The task editor writes Monday to Friday as "weekdays" and keeps "weekly" with those days only while it is not
  // changed: saving it the other way must not move a run that is due.
  const t = (more = {}) => ({ time: '08:00', repeat: 'daily', days: [], tz: 'Europe/Brussels', ...more });
  const same = [[t(), t({ repeat: 'weekly', days: [7, 6, 5, 4, 3, 2, 1] })], [t({ repeat: 'weekdays' }), t({ repeat: 'weekly', days: [5, 4, 3, 2, 1] })],
    [t({ repeat: 'weekend' }), t({ repeat: 'weekly', days: [6, 7, 7] })], [t({ repeat: 'weekly', days: [1, 3] }), t({ repeat: 'weekly', days: [3, 1] })],
    [t({ repeat: 'daily', days: [4, 2] }), t({ repeat: 'weekly', days: [2, 4] })], [t({ time: '8:00' }), t()], [t({ repeat: 'hourly', time: '09:20' }), t({ repeat: 'hourly', time: '14:20' })],
    [t(), t({ repeat: 'once' })], [t({ repeat: 'monthly' }), t()], [t({ tz: 'Mars/Olympus' }), t()], [{}, t()]];
  for (const [a, b] of same) assert.equal(sameSchedule(a, b), true, `${JSON.stringify(a)} and ${JSON.stringify(b)}`);
  const other = [[t(), t({ time: '08:01' })], [t({ repeat: 'weekdays' }), t({ repeat: 'weekly', days: [1, 2, 3, 4] })], [t({ repeat: 'weekly', days: [1] }), t({ repeat: 'weekly', days: [2] })],
    [t(), t({ tz: 'Europe/London' })], [t({ repeat: 'hourly', time: '09:20' }), t({ repeat: 'hourly', time: '09:21' })], [t({ repeat: 'hourly' }), t()], [t({ repeat: 'weekend' }), t()]];
  for (const [a, b] of other) assert.equal(sameSchedule(a, b), false, `${JSON.stringify(a)} and ${JSON.stringify(b)}`);
  // However a schedule is written, the same plan gives the same next run.
  for (const [a, b] of same) for (const after of [utc(2026, 1, 15, 12), utc(2026, 1, 17, 23, 59), utc(2026, 3, 28, 22, 30)]) assert.equal(nextRun(a, after), nextRun(b, after), `${JSON.stringify(a)} and ${JSON.stringify(b)}`);
});
