'use strict';
// The time maths of scheduled tasks: when a task runs next, in the time zone of its owner. Only sums: nothing
// here reads the clock or keeps anything, so the same question always has the same answer.

function zoned(ms, tz) {   // the wall-clock parts of an instant in a time zone
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' });
  const o = {}; for (const x of f.formatToParts(new Date(ms))) o[x.type] = x.value;
  return { y: +o.year, mo: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute, wd: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(o.weekday) + 1 };
}
function fromZoned(y, mo, d, h, mi, tz) {   // a wall-clock time in a time zone -> instant
  let t = Date.UTC(y, mo - 1, d, h, mi);
  for (let k = 0; k < 3; k++) { const z = zoned(t, tz); const diff = Date.UTC(z.y, z.mo - 1, z.d, z.h, z.mi) - Date.UTC(y, mo - 1, d, h, mi); if (!diff) break; t -= diff; }
  return t;
}
// The calendar day of an instant in a time zone, written as 2026-03-27.
function dayOf(ms, tz) { const z = zoned(ms, tz), two = n => String(n).padStart(2, '0'); return `${z.y}-${two(z.mo)}-${two(z.d)}`; }
// A time zone the task can be planned in: its own, or Brussels when it names none or one that does not exist.
function zoneOf(task) {
  if (typeof task.tz === 'string' && task.tz) try { new Intl.DateTimeFormat('en', { timeZone: task.tz }); return task.tz; } catch {}
  return 'Europe/Brussels';
}
// The first moment after `after` (in milliseconds) at which the task runs. A task that was stored with a time or
// days that make no sense is planned as well as it can be, so that it never stays without a next run.
function nextRun(task, after) {
  const tz = zoneOf(task), [h = 0, mi = 0] = String(task.time || '08:00').split(':').map(n => Number(n) || 0), rep = task.repeat || 'daily';
  if (rep === 'hourly') {
    // Every hour at the minute of the task, on the clock of its time zone: some zones are half an hour or three
    // quarters off, so that is not the same minute as in UTC.
    let t = Math.floor(after / 60000) * 60000;
    t += ((mi % 60 - zoned(t, tz).mi + 60) % 60) * 60000;
    if (t <= after) t += 3600e3;
    for (let k = 0; k < 120 && zoned(t, tz).mi !== mi % 60; k++) t += 60000;      // a clock that was moved by part of an hour in between
    return t;
  }
  const chosen = Array.isArray(task.days) ? task.days.filter(d => Number.isInteger(d) && d >= 1 && d <= 7) : [];
  const days = rep === 'weekdays' ? [1, 2, 3, 4, 5] : rep === 'weekend' ? [6, 7] : chosen.length ? chosen : [1, 2, 3, 4, 5, 6, 7];
  // From today on, one calendar day of that time zone at a time. Not 24 hours at a time: the day the clocks go
  // forward has 23, and a step from late on the evening before would land on the day after it.
  const z = zoned(after, tz);
  for (let k = 0; k < 9; k++) {
    const day = new Date(Date.UTC(z.y, z.mo - 1, z.d + k)), t = fromZoned(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), h, mi, tz);
    if (t > after && days.includes(zoned(t, tz).wd)) return t;
  }
  return null;
}

module.exports = { zoned, fromZoned, dayOf, zoneOf, nextRun };
