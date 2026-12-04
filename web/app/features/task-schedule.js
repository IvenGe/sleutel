// The schedule of a scheduled task: as the server keeps it (repeat, days, time), as its editor shows it (a kind, the
// days ticked, a time), and in words. Touches neither the page nor storage, so Node can test it.
export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WORDS = { daily: 'every day', weekdays: 'on weekdays', weekend: 'in the weekend', hourly: 'every hour', once: 'once' };
const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const ALL = [1, 2, 3, 4, 5, 6, 7], WEEKDAYS = [1, 2, 3, 4, 5], WEEKEND = [6, 7];
const isDay = d => Number.isInteger(d) && d >= 1 && d <= 7;
const daySet = days => [...new Set(days)].filter(isDay).sort((a, b) => a - b);
const known = rep => typeof rep === 'string' && Object.hasOwn(WORDS, rep);
// A time of day as the time field of the editor holds it ("07:30"), or '' for what is no time of day.
const clock = t => { const m = TIME.exec(typeof t === 'string' ? t : ''); return m ? m[1].padStart(2, '0') + ':' + m[2] : ''; };

// How the schedule of task t was written, word for word, for a schedule that the editor cannot show for certain.
function asWritten(t) {
  const days = Array.isArray(t.days) ? t.days : t.days == null ? [] : [t.days];
  const rep = known(t.repeat) ? WORDS[t.repeat] : t.repeat === 'weekly' ? 'every week' : `“${String(t.repeat ?? '')}”`;
  return [rep, days.length ? 'on ' + days.map(d => isDay(d) ? DAYS[d - 1] : JSON.stringify(d)).join(', ') : '', 'at ' + String(t.time ?? '')].filter(Boolean).join(' ');
}

// What the editor shows for the schedule of task t (nothing for a new task): kind 'days' (the days ticked), 'hourly'
// or 'once', and the time. sure: the editor shows exactly the schedule the server keeps. The editor writes only a few
// forms; a schedule in another one (a repeat this version does not know, days that are no days of the week, a time
// that is no time of day) is not guessed at: "monthly" must not become "every Monday". Then no day is ticked, and as
// gives the schedule as it was written, for a warning.
export function formOf(t) {
  if (!t) return { kind: 'days', days: WEEKDAYS, time: '07:30', sure: true, as: '' };
  const days = t.days == null ? [] : Array.isArray(t.days) ? t.days : null, time = clock(t.time);
  const sure = !!time && !!days && (t.repeat === 'weekly' ? days.length > 0 && days.every(isDay) : known(t.repeat) && !days.length);
  if (!sure) return { kind: 'days', days: [], time, sure: false, as: asWritten(t) };
  if (t.repeat === 'hourly' || t.repeat === 'once') return { kind: t.repeat, days: [], time, sure };
  return { kind: 'days', days: t.repeat === 'daily' ? ALL : t.repeat === 'weekdays' ? WEEKDAYS : t.repeat === 'weekend' ? WEEKEND : daySet(days), time, sure };
}

// What the server keeps for what the editor shows: { repeat, days, time }, in the forms the editor has always written,
// so that a task that is saved again without a change to its schedule has the same schedule. t: the task as it was
// (nothing for a new one). A schedule that was not sure and gets no day ticked stays as it was written: the server
// runs it as it always did. Gives days [] for kind 'days' with no day ticked: the editor asks for a day first.
export function scheduleOf({ kind, days, time }, t) {
  if (kind === 'hourly' || kind === 'once') return { repeat: kind, days: [], time };
  const set = daySet(days || []);
  if (!set.length && t && !formOf(t).sure) return { repeat: t.repeat, days: t.days, time };
  if (set.length === 7) return { repeat: 'daily', days: [], time };
  if (String(set) === String(WEEKDAYS)) return { repeat: 'weekdays', days: [], time };
  if (String(set) === String(WEEKEND)) return { repeat: 'weekend', days: [], time };
  return { repeat: 'weekly', days: set, time };
}

// The schedule of task t in words, as the list of tasks shows it: "on weekdays at 07:30", "every hour at :20". One that
// the editor cannot show for certain is given as it was written.
export function scheduleText(t) {
  if (!formOf(t).sure) return asWritten(t);
  return (known(t.repeat) ? WORDS[t.repeat] : 'on ' + daySet(t.days).map(d => DAYS[d - 1]).join(', ')) + (t.repeat === 'hourly' ? ` at :${String(t.time).split(':')[1]}` : ` at ${t.time}`);
}
