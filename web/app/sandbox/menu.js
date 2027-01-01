// The Computer menu: switching the sandbox on, and the computers a chat's next message may use.
import { I } from '../core/icons.js';
import { S } from '../core/settings.js';
import { app } from '../core/app.js';
import { current } from '../core/chats.js';
import { saveChats, saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { kindOf, offerOf, usedIn } from '../core/computers.js';
import { toast } from '../ui/toast.js';
import { chatComputers, computerEnv, computerGone, envById, envName, envNet, forNew, newChatsEnv, NET_TEXT, sbxEnvs, seedEnvs, switchComputer, useForNewChats } from './envs.js';
import { envSummary, sbxDown, sbxLoad, sbxPerUser, sbxTriedAt } from './api.js';
import { editEnv, envFromRepo } from './editor.js';
import { chatTerminal, chatTerminals, terminalName } from './terminal.js';
import { openSettingsAt } from '../ui/settings-pages.js';
import { subMenu } from '../ui/plusmenu.js';
import { closeMenu, heldPick, menuEl } from '../ui/menu.js';
import { renderModes } from '../ui/modes.js';
import { deviceById, deviceName, deviceState, devicesNow, ensureDevices, isDeviceKey, pausedAllNow, releaseNow } from '../paired/registry.js';
import { forgetList, listFresh } from '../paired/api.js';
import { openPairDialog } from '../paired/pair.js';
import { atText, clonedLine, menuLine, untilText } from '../paired/words.js';
import { screenPlan } from './tool.js';

/* ---- turning it on and choosing an environment ---- */
const NO_SERVER = 'The sandbox runs on the Sleutel server: open Sleutel through its own web address.';
// Why the sandbox of the server cannot run commands (sandbox/api.js sbxDown), for the pills and the lines of this menu.
// Switching the computer on asks the server, so that they say it a moment later. A sign-in to this site that ran out
// (auth) is renewed in another tab, as the terminal and the steps of a command say (a reload would end a private chat
// that is open): it does not pass by itself, so it is not said as a sandbox that does not answer for now.
const DOWN_TITLE = {
  none: 'This Sleutel server has no sandbox, so commands cannot run. Whoever runs the server can add it by running install.sh again.',
  down: 'The sandbox of this Sleutel server does not answer right now, so commands cannot run. Sleutel tries again in a minute.',
  auth: 'You are signed out of this site, so commands cannot run. Open this site in another tab to sign in again.',
};
const DOWN_LINE = { none: 'Not on this server: install.sh adds it', down: 'Does not answer right now', auth: 'You are signed out of this site' };
const DOWN_RIGHT = { none: 'Not installed', down: 'Not answering', auth: 'Signed out' };
export function toggleSandbox() {
  if (!S.sandbox.on && !SYNC.on()) { toast(NO_SERVER); return; }
  S.sandbox.on = !S.sandbox.on; saveSettings(); renderModes(); toast(S.sandbox.on ? 'Computer on: Sleutel can run commands in its sandbox' : 'Computer off');
  if (S.sandbox.on) sbxLoad();
}
export const computerCommand = { name: 'computer', note: 'turn the sandbox computer on or off', run: () => toggleSandbox() };
// Moves the chat that is open to one environment, which is then its only computer, and makes it the one for new chats
// too: what the pick-one list of this menu did before a chat could have several (window.__sl keeps it for tests).
export function pickEnv(id) {
  if (!SYNC.on()) { toast(NO_SERVER); return; }
  const c = current(); S.sandbox.env = id; S.sandbox.on = true;
  if (c) { c.envId = id; if (Array.isArray(c.computers)) c.computers = [id]; saveChats(); }
  saveSettings(); renderModes(); toast(`Computer on, in the ${id ? '“' + envName(envById(id)) + '”' : 'default'} environment`);
  sbxLoad();
}
// A paired device (paired/registry.js isDeviceKey) is a computer of a chat as an environment is, known by its own name.
const isDevice = isDeviceKey;
const nameOf = k => isDevice(k) ? deviceName(k) || 'device' : envName(computerEnv(k));
// One message can use at most this many paired devices (design device-control 1.4); they do not count as sandboxes.
const DEVICES_MAX = 3, TOO_MANY_DEVICES = `One message can use at most ${DEVICES_MAX} of your paired devices. Switch one off first.`;
// A computer of the chat that is open (or of the chat about to start) switched on or off for its next message: its line
// in this menu, or the cross of its pill. Switching one on while the computer is off turns the computer on, with the
// toast of before; with the computer on, the switch says it. One message can use no more computers than the server
// keeps sandboxes per person, so one more is refused. A chat whose only computer is gone moves to the one switched on.
// While the computer is off every switch of this menu shows off, so the one pressed turns the computer on with that
// computer alone, as the toast says: what the pick-one list did before a chat could have several. A chat without a list
// of computers (one computer, as older pages keep it) is moved as they move it, by envId alone, so that an older page's
// later move still moves it. Gives why it was not done ('' when it was), which the menu shows at that line: on a phone
// the open menu covers the toast.
export function setComputer(key, on) {
  const chat = current(), list = chatComputers(chat);
  if (!on) {
    if (!switchComputer(chat, key, false).length) toast('No computer is switched on for this chat. Its messages run no commands until you switch one on.');
    return '';
  }
  if (!SYNC.on()) { toast(NO_SERVER); return NO_SERVER; }
  const most = sbxPerUser(), device = isDevice(key), alike = k => isDevice(k) === device && !computerGone(k);
  // A device whose key two programs answer with cannot be switched on: nothing is sent to it.
  if (device && !list.includes(key) && deviceState(key) === 'cloned') { const why = clonedLine(nameOf(key)); toast(why); return why; }
  if (S.sandbox.on && !list.includes(key) && list.filter(alike).length >= (device ? DEVICES_MAX : most)) {
    const why = device ? TOO_MANY_DEVICES : `One message can use at most ${most} computers on this server. Switch one off first.`;
    toast(why); return why;
  }
  if (!S.sandbox.on && chat && !Array.isArray(chat.computers)) { chat.envId = key; saveChats(); }
  else {
    if (!S.sandbox.on) { for (const k of list) if (k !== key) switchComputer(chat, k, false); }
    else if (list.length === 1 && list[0] !== key && computerGone(list[0])) switchComputer(chat, list[0], false);
    switchComputer(chat, key, true);
  }
  if (!S.sandbox.on) { S.sandbox.on = true; saveSettings(); renderModes(); toast(device ? `Computer on, with your device “${nameOf(key)}”` : `Computer on, in the ${key ? '“' + nameOf(key) + '”' : 'default'} environment`); sbxLoad(); }
  return '';
}
// The line of the + menu that opens the Computer menu. With the sandbox on it names the computer of the open chat, or
// how many it has; a sandbox that cannot run commands on this server says so in place of its name.
export const computerEntry = ({ chat }) => {
  const list = chatComputers(chat);
  if (list.some(isDevice)) ensureDevices();          // their names, which the line and the pills show
  const right = !S.sandbox.on ? '' : !list.length ? 'None' : list.length > 1 ? `${list.length} computers` : computerGone(list[0]) ? (isDevice(list[0]) ? 'Device unpaired' : 'Pick an environment')
    : sbxDown && !isDevice(list[0]) ? DOWN_RIGHT[sbxDown] : nameOf(list[0]);
  return { label: 'Computer', sub: 'Sleutel runs commands in an isolated Linux sandbox', icon: I.terminal, right, menu: true, run: openComputerMenu };
};
// The sandbox as pills, one per computer switched on for the open chat, known by its computer (ui/modes.js p.key), so
// that a switch from a pill's menu keeps that pill. A pill is greyed out as long as its commands cannot run. With one
// computer its cross turns the computer off, as before a chat could have several; with several, each cross switches its
// own computer off for this chat. A sandbox pill is greyed out too while the sandbox of the server cannot run commands
// (sandbox/api.js sbxDown): the server is asked when that is not known yet, and again a minute after it did not answer.
export const computerPill = ({ chat }) => {
  if (!S.sandbox.on) return;
  const list = chatComputers(chat), server = SYNC.on(), what = e => `Sleutel can run commands in an isolated Linux sandbox${e ? ` (${envSummary(e)})` : ''}`;
  if (!list.length) return;
  if (list.some(isDevice)) ensureDevices();
  if (list.length === 1 && isDevice(list[0])) return [devicePill(list[0], { alone: true, server })];
  if (server && (!sbxTriedAt || (sbxDown && Date.now() - sbxTriedAt > 60000))) sbxLoad();
  const down = server ? sbxDown : '';
  if (list.length === 1) {
    const k = list[0], env = computerEnv(k), gone = computerGone(k);
    return [{ key: k, text: gone ? 'Computer: environment gone' : env ? `Computer: ${envName(env)}` : 'Computer', off: !server || gone || !!down,
      title: !server ? 'Needs the Sleutel server' : gone ? 'The environment this chat ran in no longer exists. Pick another one in the + menu under Computer; until then no command runs.' : down ? DOWN_TITLE[down] : what(env),
      remove() { S.sandbox.on = false; saveSettings(); renderModes(); } }];
  }
  const most = sbxPerUser(), used = offerOf(list, k => !computerGone(k), most, DEVICES_MAX);
  return list.map(k => {
    if (isDevice(k)) return devicePill(k, { server, out: !computerGone(k) && !used.includes(k) });
    const env = computerEnv(k), gone = computerGone(k), out = !gone && !used.includes(k);
    return { key: k, text: gone ? 'Computer: environment gone' : `Computer: ${nameOf(k)}`, off: !server || gone || out || !!down,
      title: !server ? 'Needs the Sleutel server' : gone ? 'The environment of this computer no longer exists. Switch it off in the + menu under Computer; the other computers work as usual.'
        : down ? DOWN_TITLE[down] : out ? `Only ${most} computers can work on one message on this server, so this one is not used. Switch another one off.` : what(env),
      removeLabel: gone ? 'Switch off this computer' : `Switch off “${nameOf(k)}”`, remove() { setComputer(k, false); } };
  });
};
// The pill of a paired device (design device-control 1.4): its name, greyed when it was unpaired, in the colour of an
// error when two programs answer with its key; its title says what it is, and since when it is offline. Alone, its cross
// turns the computer off as the one pill does; among several it switches this device off for the chat.
function devicePill(k, { alone = false, server = true, out = false }) {
  const d = deviceById(k), state = deviceState(k), name = nameOf(k), off = () => setComputer(k, false);
  if (state === 'unpaired') return { key: k, text: 'Device: unpaired', off: true, title: 'This device was unpaired. Switch it off in the + menu under Computer.', removeLabel: 'Switch off this computer', remove: off };
  const own = `Sleutel can ask to use your own ${d && (d.kind === 'phone' || d.os === 'android') ? 'phone' : 'computer'} “${name}”. It asks on the device, as you set there.`;
  const title = !server ? 'Needs the Sleutel server' : state === 'cloned' ? `Two programs answer as “${name}”. Its key may have been copied. Unpair it, then pair it again.`
    : out ? `Only ${DEVICES_MAX} of your paired devices can work on one message, so this one is not used. Switch another one off.`
      : d && !d.online && d.seen ? `${own} It is offline since ${atText(d.seen)}.` : own;
  // Until the list of devices has come, its name is not known yet: the pill says Device, and its name a moment later.
  return { key: k, text: deviceName(k) ? `Device: ${name}` : 'Device', off: !server || out, bad: state === 'cloned', title, removeLabel: alone ? `Turn off Computer: ${name}` : `Switch off “${name}”`,
    remove() { if (alone) { S.sandbox.on = false; saveSettings(); renderModes(); } else off(); } };
}
// The Computer menu: its switch first, then what is used most (the terminal, the way to Settings), then a switch per
// environment for the next message of this chat (of the chat about to start, on the screen of a new chat). A switch
// draws the menu again, which keeps it open with the focus on that line; the environment lines keep their places, so
// the focus finds its line again. While the computer is off no computer is on for the next message, and switching one
// on turns the computer on. refused: { key, why } of a switch that was just refused: its line says why, in place of
// what it says of its environment, so that it is seen (and read with the line) where the toast is not.
// Paired devices come after the environments, under their own heading, once this server names a release of the Sleutel
// client (paired/registry.js). The first time, that and the list of devices come a moment after the menu opens: it is
// drawn again with them while it is still open, with the focus on the line it was on. from: the line of the menu before
// that opened this one (ui/menu.js heldPick), read before the wait, so that the menu drawn again knows it too, and Esc
// there goes back to that menu as it does the second time (IMPROVE1 note 14).
const labelOf = b => ((b.querySelector('span') || b).firstChild || {}).textContent;
export function openComputerMenu(refused = null) {
  const known = releaseNow() !== null && (!releaseNow() || devicesNow()), from = heldPick();
  drawComputerMenu(refused, from);
  if (known) { if (releaseNow() && !listFresh()) ensureDevices(); return; }
  const mine = menuEl;
  // Drawn again once that is known: with the devices, or, where the server names no release, with a device key of the
  // chat read as an environment that is gone (it was left out while that was not known).
  ensureDevices().then(() => {
    if ((!releaseNow() && !chatComputers(current()).some(k => kindOf(k) === 'device')) || !mine || menuEl !== mine || !mine.isConnected) return;
    const a = document.activeElement, label = mine.contains(a) ? labelOf(a) : null, top = mine.scrollTop;
    // The menu closed with the focus in it would give the focus to the + button first, which a screen reader says
    // between two lines of one menu: the line lets it go, and the menu drawn again gives it back.
    if (label !== null) a.blur();
    closeMenu(); drawComputerMenu(refused, from);
    const back = label && menuEl && [...menuEl.querySelectorAll(':scope > button')].find(b => labelOf(b) === label);
    if (back) back.focus({ preventScroll: true });
    if (menuEl) menuEl.scrollTop = top;
  });
}
function drawComputerMenu(refused, from = null) {
  seedEnvs(); sbxLoad();
  const chat = current(), list = chatComputers(chat), on = !!S.sandbox.on, lit = k => on && list.includes(k);
  const earlier = chat ? usedIn(chat).filter(k => !list.includes(k)) : [], used = k => earlier.includes(k) ? ' · used earlier in this chat' : '';
  const line = (k, label, sub, more = {}) => ({ ...more, label, sub: refused && refused.key === k ? refused.why : sub + used(k), on: lit(k),
    run: () => { const why = setComputer(k, !lit(k)); openComputerMenu(why ? { key: k, why } : null); } });
  // A computer whose environment is gone can only be switched off: that takes it out of the chat, and its line with it,
  // so the focus goes to the line that takes its place (the menu drawn again finds a line by its place and its label).
  const gone = list.filter(k => !isDevice(k) && computerGone(k)).map(k => {
    const it = { label: 'An environment that was deleted', sub: 'Its commands cannot run. Switch it off.', on: lit(k), run: () => {
      const at = 1 + items.filter(x => !x.heading).indexOf(it);           // its place among the buttons, after Back
      setComputer(k, false); openComputerMenu();
      const b = menuEl && menuEl.querySelectorAll(':scope > button')[at];
      if (b) b.focus();
    } };
    return it;
  });
  // The one way here to make a chat's only computer the one for new chats, which the pick-one list did along the way:
  // not offered when new chats start there already, nor for the computer the chat follows (its project's).
  const only = list.length === 1 && on && !isDevice(list[0]) && !computerGone(list[0]) && list[0] !== forNew(chat) && list[0] !== newChatsEnv() ? list[0] : null;
  const onNow = list.filter(k => lit(k) && !isDevice(k) && !computerGone(k)).length;
  // The paired devices of the account, then the devices of this chat that it no longer lists (unpaired), which can
  // only be switched off, as an environment that was deleted.
  const devices = releaseNow() ? devicesNow() || [] : [], listed = new Set(devices.map(d => d.id));
  // One screen per reply (design device-control 1.4): of the devices switched on that show their screen, the line of each
  // one whose screen the next message does not use says so, and why: another one's is used, or the model of the chat
  // cannot see pictures (sandbox/tool.js screenPlan, as the reply will decide it).
  const plan = devices.length ? screenPlan(list.filter(lit), S.provider, S.model) : null;
  const screenNote = d => !plan || !lit(d.id) || !plan.screens.includes(d.id) ? '' : !plan.sees ? ' · screen not used: this model cannot see pictures'
    : plan.key && plan.key !== d.id ? ` · only commands: the screen of “${nameOf(plan.key)}” is used` : '';
  const unpaired = releaseNow() ? list.filter(k => isDevice(k) && !listed.has(k) && deviceState(k) !== 'unknown').map(k => {
    const it = { label: 'A device that was unpaired', sub: 'Its commands cannot run. Switch it off.', on: lit(k), run: () => {
      const at = 1 + items.filter(x => !x.heading).indexOf(it);
      setComputer(k, false); openComputerMenu();
      const b = menuEl && menuEl.querySelectorAll(':scope > button')[at];
      if (b) b.focus();
    } };
    return it;
  }) : [];
  const deviceLines = !releaseNow() ? [] : [{ heading: 'Your paired devices' },
    // A device whose key two programs answer with cannot be switched on: its line says so and is disabled (aria-disabled,
    // which ui/menu.js lineOf sets for a disabled line), and a press still says why, as the toast does.
    ...devices.map(d => line(d.id, d.name, d.state === 'cloned' ? clonedLine(d.name) : menuLine(d, { pausedAll: pausedAllNow(), at: atText, until: untilText }) + screenNote(d), d.state === 'cloned' ? { disabled: true } : {})),
    ...unpaired,
    { label: 'Pair a device…', icon: I.plus, dialog: true, run: () => openPairDialog({ paired: () => { forgetList(); ensureDevices({ fresh: true }); } }) }];
  const terms = chatTerminals(chat), items = [
    { label: 'Computer', sub: DOWN_LINE[sbxDown] || 'Sleutel runs commands in an isolated Linux sandbox', icon: I.terminal, on,
      run: () => { toggleSandbox(); openComputerMenu(); } },
    // With several computers in the chat the terminal is a choice of them (sandbox/terminal.js), which leads back here;
    // with a paired device alone, it is the terminal of that device.
    terms.length > 1 ? { label: 'Terminal', sub: 'Run commands yourself on a computer of this chat', icon: I.terminal, menu: true, run: () => chatTerminal(chat, openComputerMenu) }
      : { label: 'Terminal', sub: terms.length && isDevice(terms[0]) ? `Run commands yourself on “${terminalName(chat, terms[0])}”` : chat ? 'Run commands yourself in the sandbox of this chat' : 'Run commands yourself in a sandbox',
        icon: I.terminal, dialog: true, run: () => chatTerminal(chat) },
    // setSandbox is the box of sandbox/settings.js.
    { label: 'Environments, sandboxes and log', sub: 'Settings › Computer', icon: I.gear, dialog: true, run: () => openSettingsAt('setSandbox') },
    { heading: 'Computers for your next message' },
    line('', 'Default', `A fresh sandbox per chat, in memory · ${NET_TEXT[envNet(null)]}`),
    ...sbxEnvs().map(e => line(e.id, envName(e), envSummary(e))),
    ...gone,
    ...deviceLines,
    ...(only !== null ? [{ label: `Start new chats on “${nameOf(only)}”`, run: () => useForNewChats(only) }] : []),
    { label: 'New environment', icon: I.plus, dialog: true, run: () => editEnv(null) },
    { label: 'New environment from a Git repository', icon: I.plus, dialog: true, run: () => sbxLoad().then(envFromRepo) },
  ];
  // A private chat (or the one about to start) takes its sandboxes along when it is left (sandbox/tool.js
  // dropChatSandboxes); a shared workspace stays, as it holds the work of the other chats of its environment.
  const priv = chat ? !!chat.private : !!app.privateNext;
  subMenu(items, { note: 'Each computer is a sandbox with files of its own. Those switched on can run the commands of your next message in this chat, and stay on until you switch them off.'
    + (onNow > 1 ? ` This server keeps at most ${sbxPerUser()} sandboxes of yours at a time.` : '')
    + (devices.length || unpaired.length ? ' A paired device is your own computer or phone: it asks there before anything happens, as you set on it.' : '')
    + (priv ? ' This chat is private: when you leave it, its sandboxes go with their files. A shared workspace keeps what its commands wrote there.' : ''), from });
}
