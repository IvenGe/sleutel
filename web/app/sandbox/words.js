// What a step, the terminal and the model are told when the server replaced a sandbox, or while the extra packages of an
// environment wait for those of others. Imports nothing, so that it is tested without a page (test/unit/sandbox-words.test.js).

// The runner says why it removed or made again the sandbox of a chat, and which jobs of the "job" helper stopped with it
// (runner/lib/run.js told: { reason, jobs }). A reason it may give later reads as a plain replacement.
const WHY = {
  room: 'was replaced to make room for another one',
  settings: 'was made again because the settings of its environment changed',
  idle: 'was replaced because it had not been used for a while',
  disk: 'was stopped because its workspace went over its disk limit, and started again',
  gone: 'was started again because it was gone after a restart of the server',
};
// 'a', 'a and b', 'a, b and c'; past five the rest is counted, so that a sandbox with many jobs does not fill the step.
const listed = names => {
  const shown = names.slice(0, 5), more = names.length - shown.length;
  const all = more ? [...shown, `${more} more`] : shown;
  return all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`;
};
// Job names come from the sandbox, so each is read as text: no control characters (a step shows it with textContent,
// the model reads it as one line), at most 40 characters, as the runner keeps them, and an empty one is left out. The
// caller hides sandbox secrets in them first (sandbox/tool.js hideRun), so that a secret is never cut in half before.
const CONTROL = /[\u0000-\u001f\u007f]/g;
const jobsOf = jobs => Array.isArray(jobs) ? jobs.map(x => String(x).replace(CONTROL, '').trim().slice(0, 40)).filter(Boolean) : [];
// The line for a step: '' unless replaced has a reason. where names the computer when a reply has several in play.
export function replacedLine(replaced, where = '') {
  if (!replaced || typeof replaced !== 'object' || typeof replaced.reason !== 'string') return '';
  const jobs = jobsOf(replaced.jobs), what = Object.hasOwn(WHY, replaced.reason) ? WHY[replaced.reason] : 'was replaced';
  const stopped = jobs.length ? `; the ${jobs.length > 1 ? 'jobs' : 'job'} ${listed(jobs)} stopped` : '';
  return `${where ? `The sandbox of “${where}”` : 'The sandbox'} ${what}${stopped}`;
}
// The place in line of the extra packages of an environment (runner/lib/software.js gives 1 for the next one).
export const placeLine = (place, name = '') => `The extra packages of ${name ? `“${name}”` : 'this environment'} wait until the software of other environments is installed: `
  + `this one is ${place === 1 ? 'next' : `number ${place}`} in line.`;
