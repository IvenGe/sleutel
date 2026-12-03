'use strict';
// The time maths of scheduled tasks (lib/schedule.js): the parts of a moment in a time zone, the moment of a
// clock time in a time zone, and when a task runs next.
const test = require('node:test');
const assert = require('node:assert/strict');
const { zoned, fromZoned, nextRun } = require('../../lib/schedule');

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

test('a task for which no day fits has no next run', () => {
  assert.equal(nextRun({ time: '08:00', repeat: 'weekly', days: [9] }, utc(2026, 1, 15, 12)), null);
  assert.equal(nextRun({ time: '08:00', repeat: 'weekly', days: [1.5] }, utc(2026, 1, 15, 12)), null);
});

test('an hourly task runs every hour at the minute of its time', () => {
  const task = { time: '08:20', repeat: 'hourly' };
  assert.equal(iso(nextRun(task, utc(2026, 1, 15, 12, 5, 30))), '2026-01-15T12:20:00.000Z');
  assert.equal(iso(nextRun(task, utc(2026, 1, 15, 12, 20))), '2026-01-15T13:20:00.000Z');
  assert.equal(iso(nextRun(task, utc(2026, 1, 15, 23, 45))), '2026-01-16T00:20:00.000Z');
  assert.equal(iso(nextRun({ repeat: 'hourly' }, utc(2026, 1, 15, 12, 5))), '2026-01-15T13:00:00.000Z');
});

test('known problem, kept as it is: the minute of an hourly task is counted in UTC', () => {
  // In a zone that is half an hour off (India), "every hour at :00" runs at :30 on the clock there.
  const t = nextRun({ time: '08:00', repeat: 'hourly', tz: 'Asia/Kolkata' }, utc(2026, 1, 15, 12, 5));
  assert.equal(iso(t), '2026-01-15T13:00:00.000Z');
  assert.equal(zoned(t, 'Asia/Kolkata').mi, 30);
});

test('the next run is always later than the moment asked about', () => {
  const tasks = [{ time: '00:00' }, { time: '23:59', repeat: 'weekdays' }, { time: '12:30', repeat: 'weekend', tz: 'America/New_York' }, { time: '07:07', repeat: 'hourly' }];
  for (const task of tasks) for (let k = 0; k < 400; k++) {
    const after = utc(2026, 1, 1) + k * 23 * 3600e3 + k * 61e3, t = nextRun(task, after);
    assert.ok(t > after && t - after <= 8 * 86400e3, `${JSON.stringify(task)} after ${iso(after)} gave ${iso(t)}`);
  }
});
