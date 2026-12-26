// The history of a scheduled task in words, as the server keeps it (api/lib/tasks.js): a run as Options › Run history
// lists it, and how many tasks put a mark on Scheduled tasks in the rail. Touches neither the page nor storage, so
// Node can test it.

// How long a run took: 'under a second', '12 s', '3 min 5 s'; '' when that is not known.
export function took(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return 'under a second';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min` + (s % 60 ? ` ${s % 60} s` : '');
}
// Numbers as 1,234: the same on every device, whatever its language.
const count = n => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0).toLocaleString('en');

// A run of the history in one line, after when: the moment it began in words ('Today at 07:30'). run: { at, took, in,
// out, error, hand, tries }.
export function runLine(run, when) {
  const tokens = run.in > 0 || run.out > 0 ? `${count(run.in)} tokens in, ${count(run.out)} out` : 'no tokens counted';
  return [when, took(run.took), tokens, run.error ? `failed: ${run.error}` : 'done', run.hand ? 'by hand' : '', run.tries === 2 ? '2 tries' : '']
    .filter(Boolean).join(' · ');
}

// The runs of task t, the newest first. What is no run (a history written by hand) is passed over.
export const runsOf = t => (t && Array.isArray(t.runs) ? t.runs.filter(r => r && typeof r === 'object' && Number.isFinite(r.at)) : []).reverse();

// How many tasks of the list failed at their last run and wait for more: one that is switched on, or one that ran once
// and is done (its row says Done), not one that is paused. A run that failed for a moment and is asked once more
// (retryAt, api/lib/tasks.js) puts no mark yet: its retry may well go right. Nor does a task the server is running
// (running): while its retry is asked, or a new run of it, the failure before is not the last word yet.
export function failedFor(list) {
  return (Array.isArray(list) ? list : []).filter(t => t && typeof t === 'object' && typeof t.lastResult === 'string' && t.lastResult.startsWith('error: ')
    && !Number.isFinite(t.retryAt) && !(t.running && typeof t.running === 'object') && (t.enabled || (t.repeat === 'once' && !!t.lastRun))).length;
}
