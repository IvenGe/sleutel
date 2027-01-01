'use strict';
// The time maths of scheduled tasks: when a task runs next, in the time zone of its owner. Only sums: nothing
// here reads the clock or keeps anything, so the same question always has the same answer.

function zoned(ms, tz) {   // the wall-clock parts of an instant in a time zone
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
  const o = {}; for (const x of f.formatToParts(new Date(ms))) o[x.type] = x.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, wd: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(o.weekday) + 1 };
}
// A wall-clock time in a time zone -> instant. A time the clock skips (02:30 the night it goes forward in Brussels) has
// none: it is read on the clock of the day before, which gives the time as late after the jump (03:30), in zones ahead of
// UTC and behind it alike. A time the clock has twice (the night it goes back) gives the second one, in every zone: the
// loop may land on either, depending on which side of UTC the zone is, so when the instant an hour later (or half an
// hour, in the zones whose clocks move by half an hour) shows the same wall time, that later one is given. So 01:30 in
// New York the night the clocks go back is 01:30 winter time, as 02:30 in Brussels is.
function fromZoned(y, mo, d, h, mi, tz) {
  const want = Date.UTC(y, mo - 1, d, h, mi), wall = t => { const z = zoned(t, tz); return Date.UTC(z.y, z.mo - 1, z.d, z.h, z.mi); };
  const second = t => [36e5, 18e5].map(back => t + back).find(later => wall(later) === want) || t;
  let t = want;
  for (let k = 0; k < 3; k++) { const diff = wall(t) - want; if (!diff) return second(t); t -= diff; }
  return want - (wall(want - 864e5) - (want - 864e5));
}
// The calendar day of an instant in a time zone, written as 2026-03-27.
function dayOf(ms, tz) { const z = zoned(ms, tz), two = n => String(n).padStart(2, '0'); return `${z.y}-${two(z.mo)}-${two(z.d)}`; }
// A time zone the task can be planned in: its own, or Brussels when it names none or one that does not exist.
function zoneOf(task) {
  if (typeof task.tz === 'string' && task.tz) try { new Intl.DateTimeFormat('en', { timeZone: task.tz }); return task.tz; } catch {}
  return 'Europe/Brussels';
}
// What the schedule of a task comes down to, however it is written: every hour at a minute, or on some days of the
// week at a clock time, in a time zone. A task that was stored with a time or days that make no sense, or with a
// repeat this server does not know, is read as well as it can be, so that it never stays without a next run.
function plan(task) {
  const tz = zoneOf(task), [h = 0, mi = 0] = String(task.time || '08:00').split(':').map(n => Number(n) || 0), rep = task.repeat || 'daily';
  if (rep === 'hourly') return { hourly: true, mi: mi % 60, tz };
  const chosen = Array.isArray(task.days) ? [...new Set(task.days.filter(d => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b) : [];
  return { days: rep === 'weekdays' ? [1, 2, 3, 4, 5] : rep === 'weekend' ? [6, 7] : chosen.length ? chosen : [1, 2, 3, 4, 5, 6, 7], h, mi, tz };
}
// Whether two tasks run at the same moments, however their schedules are written: "weekly" on Monday to Friday is
// "weekdays", the order of the days does not count, '8:00' is 08:00, and a task that runs once runs at the next of its
// clock time, as a daily one does. A task saved again with its schedule written another way keeps the next run it has.
const sameSchedule = (a, b) => JSON.stringify(plan(a)) === JSON.stringify(plan(b));
// The first moment after `after` (in milliseconds) at which the task runs.
function nextRun(task, after) {
  const p = plan(task), { tz, mi } = p;
  if (p.hourly) {
    // Every hour at the minute of the task, on the clock of its time zone: some zones are half an hour or three
    // quarters off, so that is not the same minute as in UTC.
    let t = Math.floor(after / 60000) * 60000;
    t += ((mi - zoned(t, tz).mi + 60) % 60) * 60000;
    if (t <= after) t += 3600e3;
    for (let k = 0; k < 120 && zoned(t, tz).mi !== mi; k++) t += 60000;      // a clock that was moved by part of an hour in between
    return t;
  }
  // From today on, one calendar day of that time zone at a time. Not 24 hours at a time: the day the clocks go
  // forward has 23, and a step from late on the evening before would land on the day after it.
  const z = zoned(after, tz);
  for (let k = 0; k < 9; k++) {
    const day = new Date(Date.UTC(z.y, z.mo - 1, z.d + k)), t = fromZoned(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), p.h, mi, tz);
    if (t > after && p.days.includes(zoned(t, tz).wd)) return t;
  }
  return null;
}

module.exports = { zoned, fromZoned, dayOf, zoneOf, plan, sameSchedule, nextRun };
