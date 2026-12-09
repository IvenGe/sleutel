// The line above the steps of a reply: what was done, in a few words, once the reply is finished, and what is going
// on while it is written. Nothing here touches the page, so it is tested without one (test/unit/step-lines.test.js).

const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const roundsOf = agents => agents.reduce((n, x) => Math.max(n, x.round || 0), 0);
// Commands the person chose not to run are counted apart, so that a reply never says it ran a command it did not.
function commands(mine) {
  const skipped = mine.filter(x => x.skipped).length, ran = mine.length - skipped;
  if (!ran) return `Skipped ${plural(skipped, 'command')}`;
  return `Ran ${plural(ran, 'command')}${skipped ? `, skipped ${skipped}` : ''}`;
}
const nothing = () => '';
const unlessDone = text => st => st.done ? '' : text;
// What each kind of step has to say in that line. To add a kind of step, add a line here (and one in ui/steps.js,
// for how it is drawn); nothing below this table names a kind. Every kind has all three, and '' means nothing to say:
//   sum(mine, all)   its part of the line of a finished reply; mine are its own steps, at least one, all every step
//   live(st)         the line while the reply is written and st, a step of this kind, is the last one
//   hold(mine)       the line for as long as one of its steps keeps the whole reply waiting
// The parts of a finished reply come in the order of this table. A step of a kind that is not here adds nothing.
const LINES = [
  { t: 'agent', sum: mine => `${new Set(mine.map(x => x.who)).size} agents discussed${roundsOf(mine) > 1 ? ` in ${roundsOf(mine)} rounds` : ''}`,
    live: () => 'Agents discussing…', hold: nothing },
  { t: 'route', sum: (mine, all) => mine[0].done && !all.some(x => x.t === 'agent') ? mine[0].label : '',      // which model was chosen says little once agents discussed
    live: nothing, hold: nothing },
  { t: 'search', sum: mine => `Searched the web${mine.length > 1 ? ` ${mine.length} times` : ''}`, live: unlessDone('Searching the web…'), hold: nothing },
  { t: 'tool', sum: mine => `Used ${plural(mine.length, 'tool')}`, live: unlessDone('Using a tool…'), hold: nothing },
  { t: 'cmd', sum: commands, live: unlessDone('Running a command…'),
    hold: mine => mine.some(x => x.ask && !x.done) ? 'Waiting for your OK…' : mine.some(x => x.wait && !x.done) ? 'Setting up the environment…' : '' },
  { t: 'think', sum: () => 'Thought it through', live: unlessDone('Thinking…'), hold: nothing },
];
const ofKind = (steps, k) => steps.filter(x => x.t === k.t);
// A finished reply: what was done, with a capital for the first part only.
export function summary(steps) {
  const parts = LINES.map(k => { const mine = ofKind(steps, k); return mine.length ? k.sum(mine, steps) : ''; }).filter(Boolean);
  return parts.map((x, i) => i ? x[0].toLowerCase() + x.slice(1) : x).join(', ');
}
// A reply in the making: what it waits for, or else what its last step is doing.
export function liveLabel(steps) {
  for (const k of LINES) { const held = k.hold(ofKind(steps, k)); if (held) return held; }
  const last = steps[steps.length - 1] || {}, kind = LINES.find(k => k.t === last.t);
  return (kind && kind.live(last)) || 'Working…';
}
