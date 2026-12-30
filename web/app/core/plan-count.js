// What a work plan asks and costs: how many requests a step makes, and the line above Start and Continue that says what
// the steps still to do ask (features/plan.js). Nothing here touches the screen, the settings or the network: what it
// needs is handed to it, so Node loads and tests it.
import { money } from './prices.js';

const n = (c, w) => `${c} ${w}${c === 1 ? '' : 's'}`;
// The requests of one step: its reply, and with Multi-agent on one more for every agent in every round before it. The
// local model's own requests (the router, shortening, reading for names) and the request that names the chat are not
// counted: they go to no model a plan pays for, or not at every step.
export const perStep = ({ on, agents, rounds }) => on ? agents * rounds + 1 : 1;
// The line of a plan that waits for Start or Continue: the steps to do and their requests, and their price when the steps
// done tell it (price: dollars, or null). Under $0.001 it says nothing of a price, as the menu of a chat does not either.
// limit and over (the requests a run may ask, and a month over the budget) are what a run pauses on; the line says
// nothing of them yet.
export function costLine({ left, per, price = null, limit = Infinity, over = false }) {
  if (!(left >= 1)) return '';
  const about = typeof price === 'number' && Number.isFinite(price) && price >= 0.001 ? `, about ${money(price)}` : '';
  return `${n(left, 'step')} to do: ${n(left * per, 'request')}${per > 1 ? ` (${per} a step, with Multi-agent)` : ''}${about}.`;
}
