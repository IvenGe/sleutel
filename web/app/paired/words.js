// What the page says of a paired device (design device-control 1.3, 1.12, 1.13, 3.7): the lines of its row in Settings, the
// check code and the time a pairing code has left, the line about the server's own updates, and its lines in the activity log. Pure (no page, no
// storage), so that the unit tests read it as the page does; how a time is written is handed in.

export const OS_NAMES = { linux: 'Linux', windows: 'Windows', macos: 'Mac', android: 'Android' };
// The kinds a device decides on, from the widest to the narrowest (design 2.2), as its report names them.
const KINDS = ['commands', 'screen', 'input', 'files'];
const SCOPES = ['off', 'ask', 'allow'];

// A list in words: 'commands, screen and touch'.
const listed = w => (w.length < 2 ? w.join('') : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`);
// The mouse and keyboard of a computer is the touch of a phone.
const wordOf = (k, phone) => (k === 'input' ? (phone ? 'touch' : 'mouse') : k);

// What the device last reported of its terms, as the line under its name says it: 'commands ask each time · screen and
// mouse off · files off', or 'everything is off'. A report is a description, never a setting, and nothing trusts it
// (design 1.13): a scope it does not name counts as off. The screen and the mouse go together where they agree, files
// stand apart, as the design writes them. until(t) writes the end of a standing grant ('Fri 18:00'). '' without a report.
export function termsLine(report, { phone = false, until = t => String(t) } = {}) {
  if (!report || typeof report !== 'object' || !report.terms || typeof report.terms !== 'object') return '';
  const scope = k => (SCOPES.includes(report.terms[k]) ? report.terms[k] : 'off');
  if (KINDS.every(k => scope(k) === 'off')) return 'everything is off';
  const standing = report.standing && typeof report.standing === 'object' ? report.standing : {};
  const end = k => (scope(k) === 'allow' && Number.isFinite(standing[k]) && standing[k] > 0 ? standing[k] : null);
  const groups = [];
  for (const k of KINDS) {
    const last = groups[groups.length - 1];
    if (last && k !== 'files' && last.scope === scope(k) && last.end === end(k)) last.kinds.push(k);
    else groups.push({ scope: scope(k), end: end(k), kinds: [k] });
  }
  return groups.map(g => {
    const one = g.kinds.length === 1 && !['commands', 'files'].includes(g.kinds[0]);
    const how = g.scope === 'off' ? 'off' : g.scope === 'ask' ? (one ? 'asks each time' : 'ask each time') : g.end ? `allowed until ${until(g.end)}` : 'allowed without asking';
    return `${listed(g.kinds.map(k => wordOf(k, phone)))} ${how}`;
  }).join(' · ');
}

// How a device stands: paused in Sleutel (Pause all paired devices), offline since when it was last heard, paused on
// the device (its last report), or online. at(t) writes a time ('14:02').
export function stateOf(d, { pausedAll = false, at = t => String(t) } = {}) {
  if (pausedAll) return 'paused in Sleutel';
  if (!d.online) return d.seen ? `offline since ${at(d.seen)}` : 'offline';
  if (d.report && d.report.paused === true) return 'paused on the device';
  return 'online';
}
// The first line of a device's row: 'Windows · client 0.4.0 · online'.
export function deviceLine(d, opts) {
  return [OS_NAMES[d.os] || '', d.client ? `client ${d.client}` : '', stateOf(d, opts)].filter(Boolean).join(' · ');
}
// A device whose key two programs answer with (design 1.12): its only line, in red.
export const clonedLine = name => `Two programs answer as “${name}”. Unpair it, then pair it again.`;

// A time as the page says it: '14:02' today, with the day before that, and the year too for a day of another year (a
// step in an old chat); and the end of a standing grant: 'Fri 18:00', with the date when it is more than six days away.
// In the browser's own words for days and months.
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
export const atText = t => {
  const now = Date.now();
  return sameDay(t, now) ? new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : new Date(t).toLocaleString([], { day: 'numeric', month: 'short', ...(new Date(t).getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}), hour: '2-digit', minute: '2-digit' });
};
export const untilText = t => new Date(t).toLocaleString([], { weekday: 'short', ...(t - Date.now() > 6 * 864e5 ? { day: 'numeric', month: 'short' } : {}), hour: '2-digit', minute: '2-digit' });

// The line of a device in + › Computer (design 1.4): 'Your Windows computer · online · commands ask on the device'. What
// it allows is said only while it is online: offline or paused, that is what counts. A scope the report does not name
// counts as off, and off kinds are not named; with nothing allowed it says so.
export function menuTerms(report, { phone = false, until = t => String(t) } = {}) {
  if (!report || typeof report !== 'object' || !report.terms || typeof report.terms !== 'object') return '';
  const scope = k => (SCOPES.includes(report.terms[k]) ? report.terms[k] : 'off');
  if (KINDS.every(k => scope(k) === 'off')) return 'everything is off on the device';
  const standing = report.standing && typeof report.standing === 'object' ? report.standing : {};
  const end = k => (scope(k) === 'allow' && Number.isFinite(standing[k]) && standing[k] > 0 ? standing[k] : null);
  const groups = [];
  for (const k of KINDS.filter(x => scope(x) !== 'off')) {
    const g = groups.find(x => x.scope === scope(k) && x.end === end(k));
    if (g) g.kinds.push(k); else groups.push({ scope: scope(k), end: end(k), kinds: [k] });
  }
  return groups.map(g => `${listed(g.kinds.map(k => wordOf(k, phone)))} ${g.scope === 'ask' ? 'ask on the device' : g.end ? `allowed until ${until(g.end)}` : 'allowed without asking'}`).join(' · ');
}
export function menuLine(d, { pausedAll = false, at = t => String(t), until } = {}) {
  const phone = d.kind === 'phone' || d.os === 'android', state = stateOf(d, { pausedAll, at });
  const what = phone ? `Your ${OS_NAMES[d.os] || ''} phone`.replace('  ', ' ') : `Your ${OS_NAMES[d.os] ? OS_NAMES[d.os] + ' ' : ''}computer`;
  return [what, state, state === 'online' ? menuTerms(d.report, { phone, until }) : ''].filter(Boolean).join(' · ');
}

// What the privacy mask cannot promise on a paired device (design 5.2), in its note for a chat with a device: the
// command reaches the device with the real values, and what comes back is masked only where it is plain text.
// What is kept of a device's use (design device-control 5.1): the last line of the pairing dialog (paired/pair.js), and
// the toast of the first use of each device in this browser (sandbox/tool.js toldKept).
export const KEPT = 'What commands print is kept in the chat, like any reply; screenshots are not kept. Turn on encryption (Settings › Security) to keep chats unreadable '
  + 'on the server.';
export const MASK_DEVICE_NOTE = 'On your own device a command can read your files. The privacy mask hides the names it knows in what comes back as plain text; '
  + 'it cannot hide them in pictures or in text that a command scrambles. Keep commands on Ask every time when you use the mask.';

// The check code as both sides show it: '482 913'.
export const checkText = check => String(check ?? '').replace(/^(\d{3})(\d{3})$/, '$1 $2');
// The time a pairing code has left, in minutes and seconds: '9:41 left'.
export function leftText(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} left`;
}

// The line about the server's own updates (design 1.13 and 6.6), from what its updater wrote last (/update.json):
// nothing when it is not there or off; on hold when it refused a version because devices are paired; else the rule.
export const SIGNED_ONLY = 'Updates of this server: only signed versions are installed while a device is paired.';
export const ON_HOLD = 'Updates of this server are on hold: devices are paired, and the newest version is not signed. Ask whoever runs your Sleutel '
  + '(see the README: Paired devices, updates).';
export function updaterLine(u) {
  if (!u || typeof u !== 'object' || Array.isArray(u) || u.auto !== true || typeof u.result !== 'string' || u.result === 'off') return '';
  if (u.result === 'refused' && /Devices are paired with this server/.test(String(u.message || ''))) return ON_HOLD;
  return SIGNED_ONLY;
}

// A line of the activity log of Settings › Computer about a paired device (design 3.7, written by the server's relay,
// api/lib/audit.js ENTRIES.paired), in the log's own two lines: what (the command, as for a sandbox, or what was done or
// happened) and, after the time, the parts: the device, how the job went, its exit code. A command the server did not
// keep (encryption on, a private chat) says so; typed text is only ever a count.
const DECISIONS = { once: 'allowed once', chat: 'chat grant', standing: 'allowed without asking' };
const NOT_DONE = { denied: 'not allowed', timeout: 'no answer', offline: 'offline', busy: 'too many waiting', stopped: 'stopped' };
const REASONS = { off: 'turned off on the device', paused: 'paused on the device', 'paused-all': 'paused in Sleutel', unpaired: 'unpaired', cloned: 'two programs answer with its key',
  restarted: 'the client restarted', locked: 'the screen was locked', 'refused-by-os': 'refused by the system', terminal: 'into a terminal while commands are off', lost: 'lost on the way',
  expired: 'it came too late' };
const EVENTS = {
  pairing: () => 'Asked to be paired', pair: () => 'Paired', rename: () => 'Renamed', rotate: () => 'New key', cloned: () => 'Two programs answered with its key; jobs refused',
  restarted: () => 'The client ended during a job and started again paused', revoked: () => 'Unpaired: not seen for 180 days',
  cancel: x => (x.why === 'expired' ? 'Pairing not confirmed in time' : 'Pairing cancelled'), unpair: x => (x.by === 'device' ? 'Unpaired on the device' : 'Unpaired'),
  'pause-all': x => (x.on ? 'All paired devices paused' : 'Paired devices no longer paused'),
};
const firstLine = t => t.split('\n')[0].slice(0, 200) + (t.includes('\n') || t.length > 200 ? ' …' : '');
// A batch whose steps only looked (paired/actions.js ACTIONS: screenshot, zoom, where the pointer is; a wait between them)
// used neither the mouse nor the keyboard.
const LOOKS = ['screenshot', 'zoom', 'cursor_position'];
const looked = acts => Array.isArray(acts) && acts.some(a => LOOKS.includes(a)) && acts.every(a => LOOKS.includes(a) || a === 'wait');
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
export function logLine(x) {
  const name = typeof x.name === 'string' && x.name ? [x.name] : [];
  if (typeof x.status !== 'string') {
    const ev = typeof x.do === 'string' && Object.hasOwn(EVENTS, x.do) ? EVENTS[x.do](x) : typeof x.do === 'string' && x.do ? x.do : 'A paired device';
    return { what: ev, parts: [...name, ...(['pairing', 'pair'].includes(x.do) && typeof x.osText === 'string' && x.osText ? [x.osText] : [])] };
  }
  const what = x.do === 'run' ? (typeof x.cmd === 'string' ? firstLine(x.cmd) : '(command not kept)')
    : x.do === 'screenshot' ? `Screenshot ${Array.isArray(x.px) ? x.px.join('×') : ''}`.trim()
      : x.do === 'batch' ? (Number.isSafeInteger(x.typed) && x.typed > 0 ? `Typed ${count(x.typed, 'character')}` : looked(x.acts) ? 'Looked at the screen' : 'Used the mouse and keyboard') : String(x.do || 'A job');
  const how = x.status === 'done' ? DECISIONS[x.decision] || 'done' : NOT_DONE[x.status] || REASONS[x.reason] || (x.status === 'failed' ? 'failed' : 'refused');
  const exit = Number.isSafeInteger(x.exit) ? `exit code ${x.exit}${x.timedOut ? ' (took too long)' : ''}${Number.isFinite(x.ms) ? `, ${(x.ms / 1000).toFixed(1)} s` : ''}` : '';
  const left = Number.isSafeInteger(x.left) && x.left > 0 ? `${count(x.left, 'program')} left running` : '';
  return { what, parts: [...name, how, exit, left].filter(Boolean) };
}
