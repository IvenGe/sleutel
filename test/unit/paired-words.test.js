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
