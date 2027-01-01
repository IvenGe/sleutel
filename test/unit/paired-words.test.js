'use strict';
// What the page says of a paired device (web/app/paired/words.js; design device-control 1.3, 1.12, 1.13), checked
// without a browser: the two lines of a row in Settings › Computer › Paired devices, the check code, the time a pairing
// code has left, and the line about the server's own updates.
//   node --test test/unit/paired-words.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'paired', 'words.js');
const load = () => import(pathToFileURL(FILE).href);
const terms = (commands, screen, input, files, standing) => ({ terms: { commands, screen, input, files }, ...(standing ? { standing } : {}), paused: false, locked: false });

test('what the device reports reads as the design writes it: kinds that agree go together, files stand apart', async () => {
  const { termsLine } = await load();
  assert.equal(termsLine(terms('ask', 'off', 'off', 'off')), 'commands ask each time · screen and mouse off · files off');
  assert.equal(termsLine(terms('ask', 'ask', 'ask', 'off'), { phone: true }), 'commands, screen and touch ask each time · files off');
  assert.equal(termsLine(terms('off', 'off', 'off', 'off')), 'everything is off');
  assert.equal(termsLine(terms('ask', 'ask', 'off', 'ask')), 'commands and screen ask each time · mouse off · files ask each time');
  assert.equal(termsLine(terms('off', 'ask', 'off', 'off')), 'commands off · screen asks each time · mouse off · files off', 'one thing asks, several ask');
  assert.equal(termsLine(terms('allow', 'off', 'off', 'off', { commands: 1767000000000 }), { until: t => 'at ' + t }), 'commands allowed until at 1767000000000 · screen and mouse off · files off');
  assert.equal(termsLine(terms('allow', 'allow', 'allow', 'off', { commands: 5, screen: 6, input: 6 }), { until: t => 'T' + t }),
    'commands allowed until T5 · screen and mouse allowed until T6 · files off', 'standing grants that end at other times are told apart');
  assert.equal(termsLine(terms('allow', 'off', 'off', 'off')), 'commands allowed without asking · screen and mouse off · files off', 'a standing grant without its end');
});

test('a report the page cannot read says nothing, and a scope it does not know counts as off', async () => {
  const { termsLine } = await load();
  for (const r of [null, undefined, 'ask', [], {}, { terms: null }]) assert.equal(termsLine(r), '', JSON.stringify(r));
  assert.equal(termsLine({ terms: { commands: 'always', screen: 'ask' } }), 'commands off · screen asks each time · mouse off · files off');
});

test('the first line of a row: the system, the client and how the device stands', async () => {
  const { deviceLine, stateOf } = await load();
  const at = t => 'T' + t, d = { os: 'windows', client: '0.4.0', online: true, seen: 5, report: terms('ask', 'off', 'off', 'off') };
  assert.equal(deviceLine(d, { at }), 'Windows · client 0.4.0 · online');
  assert.equal(deviceLine({ ...d, os: 'android', online: false }, { at }), 'Android · client 0.4.0 · offline since T5');
  assert.equal(deviceLine({ ...d, os: 'macos', client: null, report: { ...d.report, paused: true } }, { at }), 'Mac · paused on the device');
  assert.equal(deviceLine({ ...d, os: 'linux' }, { at, pausedAll: true }), 'Linux · client 0.4.0 · paused in Sleutel', 'Pause all paired devices comes first');
  assert.equal(stateOf({ online: false, seen: null }), 'offline');
  assert.equal(stateOf({ online: false, seen: 5, report: { paused: true } }, { at }), 'offline since T5', 'what an offline device reported last may be old');
});

test('a device whose key answers twice, the check code and the time a code has left', async () => {
  const { clonedLine, checkText, leftText } = await load();
  assert.equal(clonedLine('Laptop'), 'Two programs answer as “Laptop”. Unpair it, then pair it again.');
  assert.equal(checkText('482913'), '482 913');
  assert.equal(checkText('004213'), '004 213');
  assert.equal(leftText(581000), '9:41 left');
  assert.equal(leftText(600000), '10:00 left');
  assert.equal(leftText(1), '0:01 left', 'a part of a second still counts');
  assert.equal(leftText(-5), '0:00 left');
});

test('the line about the server\'s updates: nothing while the updater is off, the rule, or on hold with its text', async () => {
  const { updaterLine, SIGNED_ONLY, ON_HOLD } = await load();
  assert.equal(SIGNED_ONLY, 'Updates of this server: only signed versions are installed while a device is paired.');
  assert.equal(ON_HOLD, 'Updates of this server are on hold: devices are paired, and the newest version is not signed. Ask whoever runs your Sleutel (see the README: Paired devices, updates).');
  for (const u of [null, undefined, [], 'x', {}, { auto: false, result: 'up-to-date' }, { auto: true, result: 'off' }, { auto: true }]) assert.equal(updaterLine(u), '', JSON.stringify(u));
  assert.equal(updaterLine({ auto: true, result: 'up-to-date' }), SIGNED_ONLY);
  assert.equal(updaterLine({ auto: true, result: 'refused', message: 'Not updated: 1a2b3c4 has no signature that git verify-commit accepts.' }), SIGNED_ONLY, 'refused for another reason');
  // The words of update.sh (WHY) when it refused a version because devices are paired.
  const why = 'Not updated: 1a2b3c4 has no signature that git verify-commit accepts. Devices are paired with this server, so only signed versions are installed (README: Paired devices, updates). Nothing was installed.';
  assert.equal(updaterLine({ auto: true, result: 'refused', message: why }), ON_HOLD);
});

test('the line of a device in + › Computer: what it is, how it stands, and while online what it lets ask (design 1.4)', async () => {
  const { menuLine, menuTerms } = await load();
  const at = t => 'at ' + t, until = t => 'until ' + t;
  const laptop = { name: 'Laptop', kind: 'computer', os: 'windows', online: true, seen: 5, report: terms('ask', 'off', 'off', 'off') };
  assert.equal(menuLine(laptop, { at, until }), 'Your Windows computer · online · commands ask on the device');
  assert.equal(menuLine({ ...laptop, report: terms('ask', 'ask', 'ask', 'off') }, { at }), 'Your Windows computer · online · commands, screen and mouse ask on the device');
  assert.equal(menuLine({ ...laptop, report: terms('allow', 'off', 'off', 'off', { commands: 9 }) }, { at, until: t => 'Fri ' + t }), 'Your Windows computer · online · commands allowed until Fri 9');
  assert.equal(menuLine({ ...laptop, report: terms('off', 'off', 'off', 'off') }, { at }), 'Your Windows computer · online · everything is off on the device');
  // Offline or paused, that is what counts, and the terms are not said.
  const phone = { name: 'Phone', kind: 'phone', os: 'android', online: false, seen: 1400, report: terms('ask', 'ask', 'ask', 'off') };
  assert.equal(menuLine(phone, { at }), 'Your Android phone · offline since at 1400');
  assert.equal(menuLine({ ...phone, online: true }, { at }), 'Your Android phone · online · commands, screen and touch ask on the device');
  assert.equal(menuLine({ ...laptop, report: { ...terms('ask', 'off', 'off', 'off'), paused: true } }, { at }), 'Your Windows computer · paused on the device');
  assert.equal(menuLine(laptop, { at, pausedAll: true }), 'Your Windows computer · paused in Sleutel');
  assert.equal(menuLine({ ...laptop, os: 'linux' }, { at }), 'Your Linux computer · online · commands ask on the device');
  assert.equal(menuLine({ ...laptop, os: 'macos' }, { at }), 'Your Mac computer · online · commands ask on the device');
  // A report it cannot read says nothing of its terms.
  assert.equal(menuTerms(null), '');
  assert.equal(menuTerms({ terms: 'all' }), '');
  assert.equal(menuTerms(terms('ask', 'allow', 'allow', 'off', { screen: 7, input: 7 }), { until }), 'commands ask on the device · screen and mouse allowed until until 7');
});

// The activity log of Settings › Computer (design device-control 3.7, 1.13): a line for every job a paired device did
// and for what happened to it (paired, renamed, unpaired, a copied key), in the log's own two lines: what (the command, as
// for a sandbox, or what was done) and, after the time, the device and how it went.
test('the lines of the activity log about paired devices: what was done, by which device, and how it went', async () => {
  const { logLine } = await load();
  const job = more => ({ t: 1, what: 'paired', dev: 'pd-0123456789abcdef', name: 'Laptop', chat: 'c1', do: 'run', cmd: 'git status', status: 'done', decision: 'once', exit: 0, ms: 412, ...more });
  assert.deepStrictEqual(logLine(job()), { what: 'git status', parts: ['Laptop', 'allowed once', 'exit code 0, 0.4 s'] });
  assert.deepStrictEqual(logLine(job({ decision: 'chat' })).parts, ['Laptop', 'chat grant', 'exit code 0, 0.4 s']);
  assert.deepStrictEqual(logLine(job({ decision: 'standing', exit: 2, ms: 90000, timedOut: true })).parts, ['Laptop', 'allowed without asking', 'exit code 2 (took too long), 90.0 s']);
  assert.deepStrictEqual(logLine(job({ left: 1 })).parts, ['Laptop', 'allowed once', 'exit code 0, 0.4 s', '1 program left running']);
  assert.deepStrictEqual(logLine(job({ left: 3 })).parts.pop(), '3 programs left running');
  // With encryption on, or from a private chat, the server keeps no command.
  assert.deepStrictEqual(logLine(job({ cmd: undefined, chat: 'private' })).what, '(command not kept)');
  assert.deepStrictEqual(logLine(job({ cmd: 'echo one\necho two' })).what, 'echo one …');
  assert.deepStrictEqual(logLine(job({ cmd: 'x'.repeat(300) })).what, 'x'.repeat(200) + ' …');
  // What did not run says why, in a few words.
  const no = more => logLine(job({ decision: undefined, exit: undefined, ms: undefined, ...more })).parts;
  assert.deepStrictEqual(no({ status: 'denied' }), ['Laptop', 'not allowed']);
  assert.deepStrictEqual(no({ status: 'timeout' }), ['Laptop', 'no answer']);
  assert.deepStrictEqual(no({ status: 'offline' }), ['Laptop', 'offline']);
  assert.deepStrictEqual(no({ status: 'busy' }), ['Laptop', 'too many waiting']);
  assert.deepStrictEqual(no({ status: 'stopped' }), ['Laptop', 'stopped']);
  assert.deepStrictEqual(no({ status: 'refused', reason: 'off' }), ['Laptop', 'turned off on the device']);
  assert.deepStrictEqual(no({ status: 'refused', reason: 'paused' }), ['Laptop', 'paused on the device']);
  assert.deepStrictEqual(no({ status: 'refused', reason: 'paused-all' }), ['Laptop', 'paused in Sleutel']);
  assert.deepStrictEqual(no({ status: 'refused', reason: 'unpaired' }), ['Laptop', 'unpaired']);
  assert.deepStrictEqual(no({ status: 'refused', reason: 'cloned' }), ['Laptop', 'two programs answer with its key']);
  assert.deepStrictEqual(no({ status: 'refused', reason: 'restarted' }), ['Laptop', 'the client restarted']);
  assert.deepStrictEqual(no({ status: 'refused', reason: 'something new' }), ['Laptop', 'refused']);
  assert.deepStrictEqual(no({ status: 'failed', reason: 'lost' }), ['Laptop', 'lost on the way']);
  assert.deepStrictEqual(no({ status: 'failed' }), ['Laptop', 'failed']);
  // A screenshot and the mouse and keyboard (later steps of the design): their size, never what was typed.
  assert.deepStrictEqual(logLine(job({ do: 'screenshot', cmd: undefined, exit: undefined, ms: undefined, px: [1456, 819], kb: 212, decision: 'chat' })), { what: 'Screenshot 1456×819', parts: ['Laptop', 'chat grant'] });
  assert.deepStrictEqual(logLine(job({ do: 'batch', cmd: undefined, exit: undefined, ms: undefined, acts: ['left_click', 'type', 'key'], typed: 11, status: 'denied', decision: undefined })),
    { what: 'Typed 11 characters', parts: ['Laptop', 'not allowed'] });
  assert.deepStrictEqual(logLine(job({ do: 'batch', cmd: undefined, exit: undefined, ms: undefined, acts: ['left_click'] })).what, 'Used the mouse and keyboard');
  // What happened to the device.
  const ev = (what, more = {}) => logLine({ t: 1, what: 'paired', dev: 'pd-0123456789abcdef', name: 'Laptop', do: what, ...more });
  assert.deepStrictEqual(ev('pairing', { osText: 'Windows 11' }), { what: 'Asked to be paired', parts: ['Laptop', 'Windows 11'] });
  assert.deepStrictEqual(ev('pair', { osText: 'Windows 11' }), { what: 'Paired', parts: ['Laptop', 'Windows 11'] });
  assert.deepStrictEqual(ev('cancel', { why: 'cancelled' }), { what: 'Pairing cancelled', parts: ['Laptop'] });
  assert.deepStrictEqual(ev('cancel', { why: 'expired' }), { what: 'Pairing not confirmed in time', parts: ['Laptop'] });
  assert.deepStrictEqual(ev('rename'), { what: 'Renamed', parts: ['Laptop'] });
  assert.deepStrictEqual(ev('unpair', { by: 'page' }), { what: 'Unpaired', parts: ['Laptop'] });
  assert.deepStrictEqual(ev('unpair', { by: 'device' }), { what: 'Unpaired on the device', parts: ['Laptop'] });
  assert.deepStrictEqual(ev('revoked', { by: 'sweep' }), { what: 'Unpaired: not seen for 180 days', parts: ['Laptop'] });
  assert.deepStrictEqual(ev('rotate'), { what: 'New key', parts: ['Laptop'] });
  assert.deepStrictEqual(ev('cloned'), { what: 'Two programs answered with its key; jobs refused', parts: ['Laptop'] });
  assert.deepStrictEqual(ev('restarted', { jobs: 1 }), { what: 'The client ended during a job and started again paused', parts: ['Laptop'] });
  assert.deepStrictEqual(logLine({ t: 1, what: 'paired', do: 'pause-all', on: true }), { what: 'All paired devices paused', parts: [] });
  assert.deepStrictEqual(logLine({ t: 1, what: 'paired', do: 'pause-all', on: false }), { what: 'Paired devices no longer paused', parts: [] });
  assert.deepStrictEqual(ev('something later'), { what: 'something later', parts: ['Laptop'] }, 'a line of a later server');
  assert.deepStrictEqual(logLine({ t: 1, what: 'paired' }), { what: 'A paired device', parts: [] }, 'a line it cannot read');
});

// A batch that only looked (screenshots, a closer look, where the pointer is, a wait between them) used neither the mouse
// nor the keyboard: its line says so, as the page names its steps for the server's log (paired/actions.js jobOf, do).
test('a batch of the activity log that only looked at the screen says so, and one that clicked says the mouse and keyboard', async () => {
  const { logLine } = await load();
  const batch = acts => logLine({ t: 1, what: 'paired', dev: 'pd-0123456789abcdef', name: 'Laptop', chat: 'c1', do: 'batch', acts, status: 'done', decision: 'standing' });
  assert.deepStrictEqual(batch(['screenshot', 'screenshot']), { what: 'Looked at the screen', parts: ['Laptop', 'allowed without asking'] });
  assert.strictEqual(batch(['zoom', 'wait', 'cursor_position', 'screenshot']).what, 'Looked at the screen');
  assert.strictEqual(batch(['screenshot', 'left_click']).what, 'Used the mouse and keyboard');
  assert.strictEqual(batch(['wait']).what, 'Used the mouse and keyboard', 'a wait alone looked at nothing');
  assert.strictEqual(batch([]).what, 'Used the mouse and keyboard', 'a line of a server that kept no steps');
  assert.strictEqual(batch(undefined).what, 'Used the mouse and keyboard');
  assert.strictEqual(logLine({ t: 1, what: 'paired', name: 'Laptop', do: 'batch', acts: ['screenshot', 'type'], typed: 3, status: 'done' }).what, 'Typed 3 characters');
});

// The time of a step on a paired computer (atText, in the browser's own words): the time alone today, the day and month
// with it on another day, and the year too on a day of another year, so that a step of 1 January 2026 in an old chat
// does not read as one of this year. The clock is the page's Date.now, set here; the zone is Brussels.
test('a step time of another year says its year, one of another day its day, one of today the time alone', async () => {
  const { atText } = await load(), real = Date.now, tz = process.env.TZ;
  try {
    process.env.TZ = 'Europe/Brussels';
    Date.now = () => Date.UTC(2027, 2, 15, 13);                  // 14:00 on Monday 15 March 2027 in Brussels
    const at = (y, mo, d) => new Date(y, mo - 1, d, 9, 20).getTime();
    const today = atText(at(2027, 3, 15)), day = atText(at(2027, 3, 10)), year = atText(at(2026, 3, 10)), eve = atText(at(2026, 12, 31));
    assert.doesNotMatch(today, /Mar|15|2027/, today);
    assert.match(day, /10/); assert.match(day, /Mar/); assert.doesNotMatch(day, /2027/, day);
    assert.match(year, /10/); assert.match(year, /Mar/); assert.match(year, /2026/, year);
    assert.match(eve, /2026/, eve);
  } finally { Date.now = real; if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
});
