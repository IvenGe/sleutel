// The line above the steps of a reply: what was done, in a few words, once the reply is finished, and what is going
// on while it is written. The words of the rows of a discussion between agents are here too, so that ui/steps.js only
// draws. Nothing here touches the page, so it is tested without one (test/unit/step-lines.test.js).

const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const roundsOf = agents => agents.reduce((n, x) => Math.max(n, x.round || 0), 0);
// Commands the person chose not to run are counted apart, and so are those that did not run to their end: stopped
// while they may have run, or never run because the reply was stopped or ended first (they have no exit code, ui/steps.js).
// A reply never says it ran a command it did not. The steps of a reply with several computers in play name the computer
// of each (sandbox/tool.js): the first part then says on how many computers its commands were, when that is more than one.
function commands(mine) {
  const isCut = x => !x.skipped && !x.error && x.exit == null, cut = mine.filter(isCut);
  const groups = [mine.filter(x => !x.skipped && !isCut(x)), cut.filter(x => x.stopped), cut.filter(x => !x.stopped), mine.filter(x => x.skipped)];
  const [ran, stopped, notRun, skipped] = groups.map(g => g.length), lead = groups.find(g => g.length);
  const n = new Set(lead.filter(x => typeof x.computer === 'string').map(x => x.computer)).size, where = n > 1 ? ` on ${n} computers` : '';
  const first = (ran ? `Ran ${plural(ran, 'command')}` : stopped ? `Stopped ${plural(stopped, 'command')}`
    : notRun ? `Did not run ${plural(notRun, 'command')}` : `Skipped ${plural(skipped, 'command')}`) + where;
  const rest = [ran && stopped ? `stopped ${stopped}` : '', (ran || stopped) && notRun ? `did not run ${notRun}` : '', (ran || stopped || notRun) && skipped ? `skipped ${skipped}` : ''];
  return [first, ...rest].filter(Boolean).join(', ');
}
// While a reply is written: how many commands run at once, on whichever computers. A command has started once its step
// is not done (done false, sandbox/tool.js); one that waits for an earlier one of its computer (queued) runs nothing yet.
function commandsLive(st, mine) {
  if (st.done) return '';
  const n = mine.filter(x => x.done === false && !x.queued).length;
  return n > 1 ? `Running ${n} commands…` : 'Running a command…';
}
// A command that waits for its environment holds the reply up: with several computers in play the line names it, as the
// step does (ui/steps.js). So does a command on a paired device while the device asks (deviceAsks, sandbox/tool.js): the
// line names the device, after a question of the page, which is answered here.
function commandsHold(mine) {
  if (mine.some(x => x.ask && !x.done)) return 'Waiting for your OK…';
  const asking = [...new Set(mine.filter(x => x.deviceAsks && !x.done).map(x => x.computerName))];
  if (asking.length) return asking.length > 1 ? `Asking on ${asking.length} devices…` : `Asking on “${asking[0]}”…`;
  const setting = mine.filter(x => x.wait && !x.done);
  if (!setting.length) return '';
  const names = [...new Set(setting.map(x => x.computerName))];
  return names.includes(undefined) ? 'Setting up the environment…' : names.length > 1 ? `Setting up ${names.length} computers…` : `Setting up “${names[0]}”…`;
}
const nothing = () => '';
const unlessDone = text => st => st.done ? '' : text;

/* ---- the steps of the route: the router, the privacy mask, what was remembered ---- */
// Why the local model did not read all that went out under the privacy mask, as the step about the mask says it
// (features/mask.js): 'your local model was too slow, so only the built-in patterns were used', or that none looks
// for names: 'no local model looks for names, so only the built-in patterns and your own words were used'. The line
// says it too, as it is all that shows of the steps while they are folded; otherwise it would read as if all was well.
const UNREAD = /(?:your|no) local model [^,]+(?=, so )/;
// Which model was chosen says little once agents discussed.
function routeSum(mine, all) {
  const first = mine[0].done && !all.some(x => x.t === 'agent') ? mine[0].label : '';
  const left = mine.find(x => x.done && UNREAD.test(x.reason || ''));
  if (!left) return first;
  const said = `${left.label} (${UNREAD.exec(left.reason)[0]})`;
  return !first || left === mine[0] ? said : `${first}, ${said[0].toLowerCase()}${said.slice(1)}`;
}

/* ---- a discussion between agents (features/council.js) ---- */
// Where an agent runs when that is not a service on the internet. features/council.js stores it in the step.
export const ON_DEVICE = 'on your computer';
// An agent step of today knows its place among the agents (idx) and the number of rounds; one of an older reply has
// neither, and keeps the words it always had.
const isNew = st => typeof st.idx === 'number';
const answered = st => !!st.text && !st.failed;
// 'Critic', 'Analyst and Critic', 'Analyst, Critic and Pragmatist'; '' when the names would not fit in the line.
function namesOf(list) {
  if (list.length > 3 || list.join(', ').length > 42) return '';
  return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}
// Finished: how many agents took part and in how many rounds, how many could not answer, or where a stop ended it.
function agentsSum(mine) {
  const stopped = mine.filter(x => x.stopped);
  if (stopped.length) {
    const r = roundsOf(stopped) || 1, here = mine.filter(x => (x.round || 1) === r);
    return `Stopped in round ${r}: ${here.filter(answered).length} of ${plural(here.length, 'agent')} answered`;
  }
  if (mine.every(x => x.failed)) return 'The agents could not answer';
  const rounds = roundsOf(mine), failed = new Set(mine.filter(x => x.failed).map(x => x.who)).size;
  return `${plural(new Set(mine.map(x => x.who)).size, 'agent')} discussed${rounds > 1 ? ` in ${rounds} rounds` : ''}${failed ? `, ${failed} could not answer` : ''}`;
}
// While they answer: the round, and who is still at work in it.
function agentsLive(last, mine) {
  if (!isNew(last)) return 'Agents discussing…';
  const here = mine.filter(x => isNew(x) && x.round === last.round), busy = here.filter(x => !x.done);
  if (!busy.length) return 'Agents discussing…';
  const at = last.rounds > 1 ? `Round ${last.round} of ${last.rounds} · ` : '', still = busy.length < here.length ? 'still ' : '';
  const names = namesOf(busy.map(x => x.who));
  return names ? `${at}${names} ${busy.length > 1 ? 'are' : 'is'} ${still}answering…` : `${at}${busy.length} agents are ${still}answering…`;
}
// The note under an agent that could not answer: why, and that the discussion went on. The reason names the service
// when it can; otherwise the note does.
function failedNote(st) {
  let why = String(st.failed || '').trim(); if (why && !/[.!?]$/.test(why)) why += '.';
  const who = st.place === ON_DEVICE ? 'Your local model' : st.place || '';
  const named = !who || why.includes(who) || (st.place === ON_DEVICE && /local (model|server)/i.test(why));
  return `${named ? why : `${who} had a problem: ${why.charAt(0).toLowerCase()}${why.slice(1)}`} The other agents went on without it.`.trim();
}
const AGENT_ROW = {
  answering: 'Answering…', answered: 'Answered', failed: 'Could not answer', stopped: 'Stopped', note: failedNote,
  round: (r, here) => `Round ${r} · ${here.filter(answered).length} of ${here.length} answered`,
};
const FINAL_ROW = { label: 'Final answer', writing: 'Writing…', waiting: 'Waiting…', stopped: 'Stopped' };

// What each kind of step has to say in that line. To add a kind of step, add a line here (and one in ui/steps.js,
// for how it is drawn); nothing below this table names a kind. Every kind has all three, and '' means nothing to say:
//   sum(mine, all)     its part of the line of a finished reply; mine are its own steps, at least one, all every step
//   live(st, mine)     the line while the reply is written and st, a step of this kind, is the last one
//   hold(mine)         the line for as long as one of its steps keeps the whole reply waiting
// and it may have:
//   lasting            a step of this kind goes on under the steps after it (the final answer, while it searches the
//                      web; a command, while the privacy mask reads what another one printed): when the last step has
//                      nothing to say, the last step of these kinds that is not done speaks
//   row                the words of its rows in the box (see rowWords)
// The parts of a finished reply come in the order of this table. A step of a kind that is not here adds nothing.
const LINES = [
  { t: 'agent', sum: agentsSum, live: agentsLive, hold: nothing, row: AGENT_ROW },
  { t: 'agent-final', sum: nothing, live: st => st.done ? '' : `Writing the final answer with ${st.model}…`, hold: nothing, lasting: true, row: FINAL_ROW },
  { t: 'route', sum: routeSum, live: nothing, hold: nothing, row: { stopped: 'Stopped' } },
  { t: 'search', sum: mine => `Searched the web${mine.length > 1 ? ` ${mine.length} times` : ''}`, live: unlessDone('Searching the web…'), hold: nothing },
  { t: 'tool', sum: mine => `Used ${plural(mine.length, 'tool')}`, live: unlessDone('Using a tool…'), hold: nothing },
  { t: 'cmd', sum: commands, live: commandsLive, hold: commandsHold, lasting: true },        // commands on several computers run at once
  { t: 'think', sum: () => 'Thought it through', live: unlessDone('Thinking…'), hold: nothing },
];
const ofKind = (steps, k) => steps.filter(x => x.t === k.t);
// Whether a step keeps the whole reply waiting (for an OK, for its environment): the final answer then waits as well.
export const holding = steps => LINES.some(k => !!k.hold(ofKind(steps, k)));
// A finished reply: what was done, with a capital for the first part only.
export function summary(steps) {
  const parts = LINES.map(k => { const mine = ofKind(steps, k); return mine.length ? k.sum(mine, steps) : ''; }).filter(Boolean);
  return parts.map((x, i) => i ? x[0].toLowerCase() + x.slice(1) : x).join(', ');
}
// A reply in the making: what it waits for, or else what its last step is doing, or else a step that goes on under it.
export function liveLabel(steps) {
  for (const k of LINES) { const held = k.hold(ofKind(steps, k)); if (held) return held; }
  const last = steps[steps.length - 1] || {}, kind = LINES.find(k => k.t === last.t);
  const said = kind && kind.live(last, ofKind(steps, kind));
  if (said) return said;
  const open = steps.filter(x => !x.done && LINES.some(k => k.lasting && k.t === x.t)).pop();
  if (open) { const k = LINES.find(x => x.t === open.t); return k.live(open, ofKind(steps, k)) || 'Working…'; }
  return 'Working…';
}
// The words of the rows of a kind of step, for ui/steps.js; {} for a kind that has none.
export const rowWords = t => (LINES.find(k => k.t === t) || {}).row || {};
// The link beside the line above the steps that stops a reply in the making (ui/steps.js puts it before that line).
export const STOP_WORDS = { label: 'Stop', title: 'Stop this reply (Esc)' };
