// The line above the steps of a reply: what was done, in a few words, once the reply is finished, and what is going
// on while it is written. The words of the rows of a discussion between agents are here too, so that ui/steps.js only
// draws. Nothing here touches the page, so it is tested without one (test/unit/step-lines.test.js).

const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const roundsOf = agents => agents.reduce((n, x) => Math.max(n, x.round || 0), 0);
// The commands of a reply in groups, in this order: those that ran (they have an exit code, also one that failed), those
// that may have run, as their answer was lost on its way back (sandbox/tool.js marks them lost), those
// that could not run (an error and no exit code: they never started, as the tool was unknown, the command empty, the
// environment gone, the server too old, the setup failed, the sandbox could not run it or a device refused), those stopped
// while they may have run (the reply was stopped, or the device or the server stopped it there: those have an error
// too, sandbox/tool.js marks them stopped), those never run because the reply was stopped or ended first (no exit code
// and no error, ui/steps.js), and those the person chose not to run. A reply never says it ran a command it did not. The
// steps of a reply with several computers in play name the computer of each (sandbox/tool.js): the first part then says
// on how many computers its commands were, when that is more than one.
const CMD_GROUPS = [
  { has: x => x.exit != null, first: 'Ran', rest: '' },
  { has: x => x.exit == null && !!x.lost, first: 'May have run', rest: 'may have run' },
  { has: x => x.exit == null && !!x.error && !x.stopped, first: 'Could not run', rest: 'could not run' },
  { has: x => x.exit == null && !!x.stopped && !x.lost, first: 'Stopped', rest: 'stopped' },
  { has: x => x.exit == null && !x.error && !x.stopped, first: 'Did not run', rest: 'did not run' },
];
// The screen of a paired device (sandbox/tool.js, design device-control 1.7): the uses of it that went through, on the one
// device whose screen the reply had; with commands the line says both at once ('Ran 1 command and used the screen of
// “Laptop” 7 times'). Those stopped once the device had them (the reply was stopped: sandbox/tool.js marks them stopped)
// may have clicked or typed in part, so the line says they were stopped, as their rows do (ui/steps.js), never that the
// screen could not be used. The words start in lower case: screenSum gives the capital when they come first.
// A step the reply ended while it still worked or waited (the page's question, the mask's Send, the device's question
// before it had the job) did nothing there: its row says Not done (ui/steps.js reads the same words), and so does the line.
// A batch the person skipped says Skipped, and one whose answer was lost on its way back that it may have used the screen.
export const screenWorking = st => /^(?:Using|Wants to use) the screen of |^Waiting for your OK on /.test(st.label || '');
const usedScreen = st => !!st.done && !st.error && !st.skipped && !st.stopped && !screenWorking(st);
function screens(mine) {
  const name = (mine.find(x => x.computerName) || {}).computerName, on = name ? `the screen of “${name}”` : 'the screen of the device';
  const used = mine.filter(usedScreen).length, stopped = mine.filter(x => x.stopped).length, notDone = mine.length - used - stopped;
  const rest = `${used && stopped ? `, ${plural(stopped, 'action')} stopped` : ''}${notDone ? `, ${plural(notDone, 'action')} not done` : ''}`;
  if (used) return `used ${on} ${used === 1 ? 'once' : `${used} times`}${rest}`;
  // None used: a batch the person skipped at the page's question (sandbox/tool.js marks each of its steps skipped) says
  // so, for the actions skipped; the others (the device refused them, a batch before failed) are not done, never counted
  // as the person's skip. One whose answer was lost on its way back (its steps are stopped and lost) may have been done.
  const skipped = mine.filter(x => x.skipped).length;
  if (!stopped && skipped) return `skipped ${plural(skipped, 'action')} on ${on}${mine.length > skipped ? `, ${plural(mine.length - skipped, 'action')} not done` : ''}`;
  if (stopped && mine.every(x => !x.stopped || x.lost)) return `may have used ${on}${rest}`;
  return stopped ? `stopped on ${on}${rest}` : `could not use ${on}`;
}
const screenSum = (mine, all) => all.some(x => x.t === 'cmd') ? '' : (s => s[0].toUpperCase() + s.slice(1))(screens(mine));
function commands(mine, all = []) {
  const shots = all.filter(x => x.t === 'screen');
  return commandsOnly(mine) + (shots.length ? ` and ${screens(shots)}` : '');
}
// While a screen step works, waits for the page's OK (a screenshot held for Send under the privacy mask), or the device
// asks: as for a command (commandsHold).
function screenHold(mine) {
  if (mine.some(x => x.ask && !x.done)) return 'Waiting for your OK…';
  const asking = [...new Set(mine.filter(x => x.deviceAsks && !x.done).map(x => x.computerName))];
  return asking.length ? `Asking on “${asking[0]}”…` : '';
}
const screenLive = (st, mine) => st.done ? '' : `Using ${(mine.find(x => x.computerName) || {}).computerName ? `the screen of “${mine.find(x => x.computerName).computerName}”` : 'the screen'}…`;
function commandsOnly(mine) {
  const groups = [...CMD_GROUPS.map(g => ({ ...g, of: mine.filter(x => !x.skipped && g.has(x)) })), { first: 'Skipped', rest: 'skipped', of: mine.filter(x => x.skipped) }];
  const i = groups.findIndex(g => g.of.length), lead = groups[i].of;
  const n = new Set(lead.filter(x => typeof x.computer === 'string').map(x => x.computer)).size, where = n > 1 ? ` on ${n} computers` : '';
  const rest = groups.slice(i + 1).filter(g => g.of.length).map(g => `${g.rest} ${g.of.length}`);
  return [`${groups[i].first} ${plural(lead.length, 'command')}${where}`, ...rest].join(', ');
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

/* ---- the files of a paired device (sandbox/tool.js onFiles; design device-control 2.2, build step P11) ---- */
// What was done with the files of a device, by what was done ('Read 2 files and wrote 1 file on “Laptop”'), then how many
// were not done; a turn the person skipped, or that did nothing, says so. The device of the first step names them all:
// the tool names the device of each call, and a reply rarely uses the files of two.
const FILE_DONE = [['list', 'listed', 'folder'], ['read', 'read', 'file'], ['write', 'wrote', 'file']];
// A file the reply ended while it still worked or waited (its label says what it was about to do) was not done.
export const filesWorking = st => /^(?:Listing|Reading|Writing|Wants to use the files of|Waiting for your OK on) /.test(st.label || '');
function filesSum(mine) {
  const name = (mine.find(x => x.computerName) || {}).computerName, on = name ? ` on “${name}”` : ' on the device';
  const done = mine.filter(x => x.done && !x.error && !x.skipped && !x.stopped && !filesWorking(x)), skipped = mine.filter(x => x.skipped).length, rest = mine.length - done.length - skipped;
  const did = FILE_DONE.map(([op, word, what]) => { const n = done.filter(x => x.op === op).length; return n ? `${word} ${plural(n, what)}` : ''; }).filter(Boolean);
  const cap = s => s[0].toUpperCase() + s.slice(1);
  if (did.length) return cap(`${did.length > 1 ? `${did.slice(0, -1).join(', ')} and ${did[did.length - 1]}` : did[0]}${on}${rest ? `, ${rest} not done` : ''}${skipped ? `, ${skipped} skipped` : ''}`);
  if (skipped && !rest) return `Skipped ${plural(skipped, 'file')}${on}`;
  return mine.some(x => x.stopped) ? `Stopped${on}` : `Could not use the files${name ? ` of “${name}”` : ' of the device'}`;
}
const filesLive = (st, mine) => st.done ? '' : `Using the files${(mine.find(x => x.computerName) || {}).computerName ? ` of “${mine.find(x => x.computerName).computerName}”` : ''}…`;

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
  { t: 'screen', sum: screenSum, live: screenLive, hold: screenHold, lasting: true },        // the screen of a paired device: a batch of actions
  { t: 'files', sum: filesSum, live: filesLive, hold: screenHold, lasting: true },         // the files of a paired device: the files of a turn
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
