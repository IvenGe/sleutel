// What a work plan asks and costs: how many requests a step makes, and the line above Start and Continue that says what
// the steps still to do ask (features/plan.js). Nothing here touches the screen, the settings or the network: what it
// needs is handed to it, so Node loads and tests it.
import { money } from './prices.js';

const n = (c, w) => `${c} ${w}${c === 1 ? '' : 's'}`;
// The requests of one step: its reply, and with Multi-agent on one more for every agent in every round before it. The
// local model's own requests (the router, shortening, reading for names) are not counted: they go to no model a plan
// pays for. Two more are not known from the settings: the request that names a new chat goes with the first answer
// (extra in the line, and runPlan counts it), and a reply that runs commands asks once more for every round of them
// (commandRounds, counted once the step is done).
export const perStep = ({ on, agents, rounds }) => on ? agents * rounds + 1 : 1;
// The requests a reply asked after its first: a reply that ran commands asked its model once more, with the whole
// conversation, after every round of them. A round runs one command or more, so one is counted for every command: never
// fewer than went out, so that a run pauses early rather than late.
export const commandRounds = m => m && m.role === 'assistant' && Array.isArray(m.steps) ? m.steps.filter(st => st && st.t === 'cmd').length : 0;

// The requests a run of a plan may ask before it pauses (Settings › Modes › Work plan › Pause after). A value that is not
// one of these (none set yet, or one written by hand or by a device of another version) counts as the default, so that
// no setting can take the pause away.
export const PLAN_LIMITS = [10, 20, 40, 100, 200];
export const PLAN_LIMIT = 40;
export const limitOf = v => {
  const k = typeof v === 'number' || typeof v === 'string' ? +v : NaN;
  return PLAN_LIMITS.includes(k) ? k : PLAN_LIMIT;
};
// How many steps a run from Start or Continue takes before it pauses at the limit: the first step always goes, even one
// that alone asks more than the limit, so that Continue always goes on; after it a step goes while the run stays within
// the limit (mayAsk). extra: what the first step asks on top (the name of a new chat).
export const stepsInRun = ({ left, per, limit, extra = 0 }) => left > 0 ? Math.min(left, Math.max(1, Math.floor((limit - extra) / Math.max(1, per)))) : 0;
// Whether a run asks its next step: '' when it does, else why it pauses. used: the requests the run asked so far (the
// plan's own counts when the run follows it); per: what the next step asks; over: this month's costs are over the budget.
// When both hold the limit is said, as it is what this run reached; the line above Continue says the budget all the same
// (costLine).
export function mayAsk({ first, used, per, limit, over }) {
  if (first) return '';
  if (used + per > limit) return 'limit';
  return over ? 'budget' : '';
}
// Why a plan paused, in its panel, and the toast at that moment. step: the step Continue asks next.
export function pausedWhy(kind, { used, limit, step, month, budget } = {}) {
  return kind === 'budget'
    ? `Paused: this month's costs, ${money(month)}, are over your budget of ${money(budget)} (Usage & costs). Continue goes on with step ${step}.`
    : `Paused after ${used} requests, at your limit of ${limit} (Settings › Modes › Work plan). Continue goes on with step ${step}.`;
}
export const pausedToast = (kind, limit) => kind === 'budget' ? 'Work plan paused: this month is over your budget' : `Work plan paused at your limit of ${limit} requests`;

// The line of a plan that waits for Start or Continue: the steps to do and their requests, and their price when the steps
// done tell it (price: dollars, or null). Under $0.001 it says nothing of a price, as the menu of a chat does not either.
// extra: 1 when the first step's answer has a new chat named, a request of its own. Then where the run pauses: after each
// step while this month is over the budget (over), else at the limit when the steps left ask more than it.
export function costLine({ left, per, price = null, limit = Infinity, over = false, extra = 0 }) {
  if (!(left >= 1)) return '';
  const about = typeof price === 'number' && Number.isFinite(price) && price >= 0.001 ? `, about ${money(price)}` : '';
  const k = stepsInRun({ left, per, limit, extra });
  const pause = over && left > 1 ? " This month's costs are over your budget, so it pauses after each step."
    : k < left ? ` It pauses after ${n(k, 'step')} (${n(k * per + extra, 'request')}), at your limit of ${limit}.` : '';
  const why = [per > 1 ? `${per} a step, with Multi-agent` : '', extra ? 'one to name the chat' : ''].filter(Boolean).join(', and ');
  return `${n(left, 'step')} to do: ${n(left * per + extra, 'request')}${why ? ` (${why})` : ''}${about}.${pause}`;
}
