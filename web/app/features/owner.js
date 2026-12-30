// Settings › Account for the owner of the site (OWNER_EMAIL, api/lib/owner.js): the people who use the server, with what
// each spent on the site's Claude key this month, and a check of the server. Nobody else sees these sections, and their
// page never asks the owner's routes.
import { el } from '../core/dom.js';
import { SYNC } from '../core/sync.js';
import { money } from '../core/prices.js';
import { sizeWords } from '../core/backup-file.js';
import { badge, settingList, settingRow, settingSection } from '../ui/controls.js';
import { refreshPart } from '../ui/settings-pages.js';

// Whether the last GET /me said this account is the owner's. In memory only, never stored or synced: it ends with the page.
let owner = false;
export const isOwner = () => owner;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const FAILED = 'Could not be read just now. Choose Check again.';
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// Money as the costs of the page say it, with nothing spent as $0.00 (money gives three decimals under ten cents).
const dollars = v => (v === 0 ? '$0.00' : money(v));
// A day of meta.json ('2026-12-28', or a moment), as '28 Dec 2026'; nothing when it is no day.
function dayWords(s) {
  const t = Date.parse(s); if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;
}
// A moment as this device's clock says it: '30 Dec 2026, 02:10'.
function momentWords(t) {
  const d = new Date(t), two = n => String(n).padStart(2, '0');
  return `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}
// How long before the server's own moment (at) something was: by the server's clock, so a device's clock that is off
// does not change it.
function ago(then, at) {
  const m = Math.floor(Math.max(0, at - then) / 60e3);
  if (m < 1) return 'just now';
  if (m < 60) return plural(m, 'minute', 'minutes') + ' ago';
  const h = Math.floor(m / 60);
  return h < 48 ? plural(h, 'hour', 'hours') + ' ago' : plural(Math.floor(h / 24), 'day', 'days') + ' ago';
}
const monthName = ym => MONTHS[Number(String(ym || '').slice(5, 7)) - 1] || MONTHS[new Date().getUTCMonth()];
const failedLine = () => { const p = el('p', 'owner-failed'); p.textContent = FAILED; return p; };

/* ---- People ---- */
// What a person spent this month against their limit: '$3.20 of $20.00', '$3.20, no limit', '$20.37 of $20.00, limit reached'.
function spendWords(p) {
  if (typeof p.spent !== 'number') return 'Not known just now';
  if (typeof p.limit !== 'number') return `${dollars(p.spent)}, no limit`;
  return `${dollars(p.spent)} of ${dollars(p.limit)}${p.spent >= p.limit ? ', limit reached' : ''}`;
}
// The line under a person: their last visit, what they keep on the server and the sandboxes that run; a part not known is left out.
function detailWords(p) {
  const parts = [];
  const seen = dayWords(p.seenAt);
  if (seen) parts.push('Last here ' + seen);
  parts.push(typeof p.bytes === 'number' ? sizeWords(p.bytes) + ' on the server' : 'size being counted');
  if (typeof p.sandboxes === 'number' && p.sandboxes > 0) parts.push(plural(p.sandboxes, 'sandbox', 'sandboxes') + ' running');
  return parts.join(' · ');
}
function peoplePart(data, mine) {
  const list = data && Array.isArray(data.people) ? data.people : null;
  const sec = settingSection({ id: 'ownerPeople', title: 'People', count: list ? list.length : null,
    desc: `What each person used of Claude on this site in ${monthName(data && data.month)} (UTC), and what they keep on the server.` });
  if (!list) { sec.appendChild(failedLine()); return sec; }
  const rows = list.map((p, i) => ({
    key: 'person-' + i,
    name: typeof p.email === 'string' ? p.email + (p.email === mine ? ' (you)' : '') : 'Address not known',
    detail: detailWords(p), col: spendWords(p),
  }));
  sec.appendChild(settingList({ id: 'ownerPeople', columns: ['Person', 'This month'], rows, search: 'Search people' }));
  return sec;
}

/* ---- Server check ---- */
// Each check: [name, ok, line]. What Anthropic last said of the road to Claude, newer than its last answer, needs a look.
function claudeCheck(c, at) {
  const file = c.limitsFile || {}, words = [];
  let ok = true;
  if (!c.key) words.push('Not included: SITE_ANTHROPIC_KEY is not set.');
  else {
    const e = c.lastError && (!c.lastOk || c.lastError.at >= c.lastOk) ? c.lastError : null;
    if (e) {
      ok = false;
      const when = ago(e.at, at);
      if (e.status === 401 || e.status === 403) words.push(`Anthropic refused the key of the site (${e.status}) ${when}.`);
      else if (e.status === 429) words.push(`Anthropic said the key of the site is over a limit of its account (429) ${when}.`);
      else if (e.status) words.push(`Anthropic answered with an error (${e.status}) ${when}.`);
      else if (e.reason === 'silent') words.push(`Anthropic gave no answer in time ${when}.`);
      else words.push(`The server could not reach Anthropic ${when}.`);
    } else words.push(c.lastOk ? `Works; last answer ${ago(c.lastOk, at)}.` : 'No answer from Claude through this server since the API started.');
    const own = file.set && file.lines ? `, ${plural(file.lines, 'address', 'addresses')} with their own` : '';
    words.push(typeof c.limit === 'number' ? `Limit ${dollars(c.limit)} a month per person${own}.` : `No limit a month per person${own}.`);
  }
  if (file.set && file.readable === false) { ok = false; words.push('The file of limits cannot be read just now (it must be readable for group 1000).'); }
  else if (file.set && file.bad > 0) {
    ok = false;
    const at = Array.isArray(file.badLines) && file.badLines.length ? ` (line${file.badLines.length === 1 ? '' : 's'} ${file.badLines.join(', ')}${file.bad > file.badLines.length ? ' and more' : ''})` : '';
    words.push(`${plural(file.bad, 'line', 'lines')} of the file of limits could not be read${at}.`);
  }
  return ['Claude on this site', ok, words.join(' ')];
}
// The nightly copy (api/lib/backup.js state), in UTC as the server names and makes the copies: when the last good one was
// made and when the next is due, or why the last one stopped (and then it needs a look), or why none is made.
function utcWords(t) {
  const d = new Date(t), two = n => String(n).padStart(2, '0');
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
}
// The next copy, by the server's moment (at): later today, in the coming night (before 06:00 the next day), tomorrow, or a day.
function nextWords(next, at) {
  if (!Number.isFinite(next) || !Number.isFinite(at)) return '';
  if (next <= at) return 'The next one is made in a moment.';
  const hour = `${String(new Date(next).getUTCHours()).padStart(2, '0')}:00 UTC`, days = Math.floor(next / 86400e3) - Math.floor(at / 86400e3);
  if (days === 0) return `Next today at ${hour}.`;
  if (days === 1) return `Next ${new Date(next).getUTCHours() < 6 ? 'tonight' : 'tomorrow'} at ${hour}.`;
  return `Next on ${dayWords(new Date(next).toISOString())} at ${hour}.`;
}
function copyCheck(b, at) {
  if (!b.set) return [true, 'Not set up on this server.'];
  if (b.why === 'inside') return [false, 'BACKUP_DIR is inside the data folder, so no copy is made.'];
  const last = b.last && typeof b.last === 'object' && Number.isFinite(b.last.at) ? b.last : null;
  const failed = b.lastError && typeof b.lastError === 'object' && Number.isFinite(b.lastError.at) ? b.lastError : null;
  if (failed && !(last && last.at >= failed.at)) {
    const why = failed.why === 'disk' ? 'the disk was too full' : `it could not be made (${failed.why})`;
    return [false, `The last copy stopped ${utcWords(failed.at)}: ${why}.${last ? ' The copies before it are kept.' : ''}`];
  }
  const kept = `${b.keep} ${b.keep === 1 ? 'is' : 'are'} kept`, next = nextWords(b.next, at);
  const line = last ? `Last copy ${utcWords(last.at)}${typeof last.bytes === 'number' ? ` (${sizeWords(last.bytes)})` : ''}; ${kept}.` : `No copy yet; ${kept}.`;
  return [true, next ? `${line} ${next}` : line];
}
function checksOf(h) {
  const r = h.runner || {}, d = h.disk || {}, data = h.data || {}, b = h.backup || {}, v = h.versions || {};
  // A runner that answered, but not for every account within the five seconds of a round (api/lib/owner.js), gives no
  // sum of what runs: the row says so, and never '0 sandboxes running'.
  const images = plural((r.images || []).length, 'image', 'images');
  const runner = !r.set ? [true, 'Not installed on this server.']
    : !r.reachable ? [false, 'The runner does not answer.']
    : typeof r.running !== 'number' ? [true, `${images}; the sandboxes that run could not all be counted in five seconds.`]
    : [true, `${images}; ${plural(r.running, 'sandbox', 'sandboxes')} running.`];
  const disk = typeof d.free === 'number' && typeof d.total === 'number' ? [!d.low, `${sizeWords(d.free)} free of ${sizeWords(d.total)}.`] : [false, 'Could not be read.'];
  const client = v.client && v.client !== 'none' ? `Sleutel client ${v.client}` : 'no Sleutel client';
  return [
    claudeCheck(h.claude || {}, h.at),
    ['Sandbox computer', ...runner],
    ['Free disk', ...disk],
    ['Data', true, typeof data.bytes === 'number' ? `${sizeWords(data.bytes)} in the data folder.` : 'Being counted.'],
    ['Nightly copy', ...copyCheck(b, h.at)],
    ['Versions', true, Number.isFinite(v.started) ? `API running since ${momentWords(v.started)}; ${client}.` : `The API did not say when it started; ${client}.`],
  ];
}
function healthPart(h) {
  // Check again draws the box anew; 'news' gives the focus back to this button once that is done (ui/settings-pages.js).
  const sec = settingSection({ id: 'ownerHealth', title: 'Server check', action: { id: 'ownerAgain', label: 'Check again', run: () => refreshPart(ownerSettings.box, 'news') } });
  if (!h || typeof h !== 'object') { sec.appendChild(failedLine()); return sec; }
  for (const [name, ok, line] of checksOf(h)) sec.appendChild(settingRow({ name, desc: line, control: ok ? badge('OK') : badge('Check', 'warn') }).row);
  return sec;
}

// The box of the Account page: nothing without sync; else /me says whether this is the owner (a /me that fails keeps
// what the last one said), and only then are the two routes asked, together. What the box showed stays until both
// answered (or failed), and then both sections are drawn at once.
const ask = path => SYNC.api('GET', path).catch(() => null);
async function fill(box) {
  if (!SYNC.on()) { owner = false; box.textContent = ''; return; }
  const me = await ask('/me');
  if (me && typeof me === 'object') owner = me.owner === true;
  if (!owner) { box.textContent = ''; return; }
  const [people, health] = await Promise.all([ask('/owner/people'), ask('/owner/health')]);
  box.replaceChildren(peoplePart(people, (me && me.email) || SYNC.account()), healthPart(health));
}
export const ownerSettings = { box: 'setOwner', fill, holds: ['ss-ownerPeople', 'ss-ownerHealth', 'ownerAgain'] };
