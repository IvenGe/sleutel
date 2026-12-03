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
// The first moment after `after` (in milliseconds) at which the task runs; null when there is none in the next days.
function nextRun(task, after) {
  const tz = task.tz || 'Europe/Brussels', [h, mi] = String(task.time || '08:00').split(':').map(Number), rep = task.repeat || 'daily';
  if (rep === 'hourly') { const t = new Date(after); t.setUTCSeconds(0, 0); t.setUTCMinutes(mi || 0); while (t.getTime() <= after) t.setTime(t.getTime() + 3600e3); return t.getTime(); }
  const days = rep === 'weekdays' ? [1, 2, 3, 4, 5] : rep === 'weekend' ? [6, 7] : Array.isArray(task.days) && task.days.length ? task.days : [1, 2, 3, 4, 5, 6, 7];
  for (let k = 0; k < 9; k++) {
    const z = zoned(after + k * 86400e3, tz), t = fromZoned(z.y, z.mo, z.d, h || 0, mi || 0, tz);
    if (t > after && days.includes(zoned(t, tz).wd)) return t;
  }
  return null;
}

module.exports = { zoned, fromZoned, nextRun };
