// The Computer menu: switching the sandbox on, and the computers a chat's next message may use.
import { I } from '../core/icons.js';
import { S } from '../core/settings.js';
import { current } from '../core/chats.js';
import { saveChats, saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { offerOf, usedIn } from '../core/computers.js';
import { toast } from '../ui/toast.js';
import { chatComputers, computerEnv, computerGone, envById, envName, envNet, forNew, NET_TEXT, sbxEnvs, seedEnvs, switchComputer, useForNewChats } from './envs.js';
import { envSummary, sbxLoad, sbxPerUser } from './api.js';
import { editEnv, envFromRepo } from './editor.js';
import { chatTerminal, chatTerminals } from './terminal.js';
import { openSettingsAt } from '../ui/settings-pages.js';
import { subMenu } from '../ui/plusmenu.js';
import { menuEl } from '../ui/menu.js';
import { renderModes } from '../ui/modes.js';

/* ---- turning it on and choosing an environment ---- */
const NO_SERVER = 'The sandbox runs on the Sleutel server: open Sleutel through its own web address.';
export function toggleSandbox() {
  if (!S.sandbox.on && !SYNC.on()) { toast(NO_SERVER); return; }
  S.sandbox.on = !S.sandbox.on; saveSettings(); renderModes(); toast(S.sandbox.on ? 'Computer on: Sleutel can run commands in its sandbox' : 'Computer off');
}
export const computerCommand = { name: 'computer', note: 'turn the sandbox computer on or off', run: () => toggleSandbox() };
// Moves the chat that is open to one environment, which is then its only computer, and makes it the one for new chats
// too: what the pick-one list of this menu did before a chat could have several (window.__sl keeps it for tests).
export function pickEnv(id) {
  if (!SYNC.on()) { toast(NO_SERVER); return; }
  const c = current(); S.sandbox.env = id; S.sandbox.on = true;
  if (c) { c.envId = id; if (Array.isArray(c.computers)) c.computers = [id]; saveChats(); }
  saveSettings(); renderModes(); toast(`Computer on, in the ${id ? '“' + envName(envById(id)) + '”' : 'default'} environment`);
}
const nameOf = k => envName(computerEnv(k));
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
  const most = sbxPerUser();
  if (S.sandbox.on && !list.includes(key) && list.filter(k => !computerGone(k)).length >= most) {
    const why = `One message can use at most ${most} computers on this server. Switch one off first.`;
    toast(why); return why;
  }
  if (!S.sandbox.on && chat && !Array.isArray(chat.computers)) { chat.envId = key; saveChats(); }
  else {
    if (!S.sandbox.on) { for (const k of list) if (k !== key) switchComputer(chat, k, false); }
    else if (list.length === 1 && list[0] !== key && computerGone(list[0])) switchComputer(chat, list[0], false);
    switchComputer(chat, key, true);
  }
  if (!S.sandbox.on) { S.sandbox.on = true; saveSettings(); renderModes(); toast(`Computer on, in the ${key ? '“' + nameOf(key) + '”' : 'default'} environment`); }
  return '';
}
// The line of the + menu that opens the Computer menu. With the sandbox on it names the computer of the open chat, or
// how many it has.
export const computerEntry = ({ chat }) => {
  const list = chatComputers(chat);
  const right = !S.sandbox.on ? '' : !list.length ? 'None' : list.length > 1 ? `${list.length} computers` : computerGone(list[0]) ? 'Pick an environment' : nameOf(list[0]);
  return { label: 'Computer', sub: 'Sleutel runs commands in an isolated Linux sandbox', icon: I.terminal, right, menu: true, run: openComputerMenu };
};
// The sandbox as pills, one per computer switched on for the open chat, known by its computer (ui/modes.js p.key), so
// that a switch from a pill's menu keeps that pill. A pill is greyed out as long as its commands cannot run. With one
// computer its cross turns the computer off, as before a chat could have several; with several, each cross switches its
// own computer off for this chat.
export const computerPill = ({ chat }) => {
  if (!S.sandbox.on) return;
  const list = chatComputers(chat), server = SYNC.on(), what = e => `Sleutel can run commands in an isolated Linux sandbox${e ? ` (${envSummary(e)})` : ''}`;
  if (!list.length) return;
  if (list.length === 1) {
    const k = list[0], env = computerEnv(k), gone = computerGone(k);
    return [{ key: k, text: gone ? 'Computer: environment gone' : env ? `Computer: ${envName(env)}` : 'Computer', off: !server || gone,
      title: !server ? 'Needs the Sleutel server' : gone ? 'The environment this chat ran in no longer exists. Pick another one in the + menu under Computer; until then no command runs.' : what(env),
      remove() { S.sandbox.on = false; saveSettings(); renderModes(); } }];
  }
  const most = sbxPerUser(), used = offerOf(list, k => !computerGone(k), most);
  return list.map(k => {
    const env = computerEnv(k), gone = computerGone(k), out = !gone && !used.includes(k);
    return { key: k, text: gone ? 'Computer: environment gone' : `Computer: ${nameOf(k)}`, off: !server || gone || out,
      title: !server ? 'Needs the Sleutel server' : gone ? 'The environment of this computer no longer exists. Switch it off in the + menu under Computer; the other computers work as usual.'
        : out ? `Only ${most} computers can work on one message on this server, so this one is not used. Switch another one off.` : what(env),
      removeLabel: gone ? 'Switch off this computer' : `Switch off “${nameOf(k)}”`, remove() { setComputer(k, false); } };
  });
};
// The Computer menu: its switch first, then what is used most (the terminal, the way to Settings), then a switch per
// environment for the next message of this chat (of the chat about to start, on the screen of a new chat). A switch
// draws the menu again, which keeps it open with the focus on that line; the environment lines keep their places, so
// the focus finds its line again. While the computer is off no computer is on for the next message, and switching one
// on turns the computer on. refused: { key, why } of a switch that was just refused: its line says why, in place of
// what it says of its environment, so that it is seen (and read with the line) where the toast is not.
export function openComputerMenu(refused = null) {
  seedEnvs(); sbxLoad();
  const chat = current(), list = chatComputers(chat), on = !!S.sandbox.on, lit = k => on && list.includes(k);
  const earlier = chat ? usedIn(chat).filter(k => !list.includes(k)) : [], used = k => earlier.includes(k) ? ' · used earlier in this chat' : '';
  const line = (k, label, sub) => ({ label, sub: refused && refused.key === k ? refused.why : sub + used(k), on: lit(k),
    run: () => { const why = setComputer(k, !lit(k)); openComputerMenu(why ? { key: k, why } : null); } });
  // A computer whose environment is gone can only be switched off: that takes it out of the chat, and its line with it,
  // so the focus goes to the line that takes its place (the menu drawn again finds a line by its place and its label).
  const gone = list.filter(computerGone).map(k => {
    const it = { label: 'An environment that was deleted', sub: 'Its commands cannot run. Switch it off.', on: lit(k), run: () => {
      const at = 1 + items.filter(x => !x.heading).indexOf(it);           // its place among the buttons, after Back
      setComputer(k, false); openComputerMenu();
      const b = menuEl && menuEl.querySelectorAll(':scope > button')[at];
      if (b) b.focus();
    } };
    return it;
  });
  // The one way here to make a chat's only computer the one for new chats, which the pick-one list did along the way.
  const only = list.length === 1 && on && !computerGone(list[0]) && list[0] !== forNew() ? list[0] : null;
  const onNow = list.filter(k => lit(k) && !computerGone(k)).length;
  const items = [
    { label: 'Computer', sub: 'Sleutel runs commands in an isolated Linux sandbox', icon: I.terminal, on,
      run: () => { toggleSandbox(); openComputerMenu(); } },
    // With several computers in the chat the terminal is a choice of them (sandbox/terminal.js), which leads back here.
    chatTerminals(chat).length > 1 ? { label: 'Terminal', sub: 'Run commands yourself on a computer of this chat', icon: I.terminal, menu: true, run: () => chatTerminal(chat, openComputerMenu) }
      : { label: 'Terminal', sub: chat ? 'Run commands yourself in the sandbox of this chat' : 'Run commands yourself in a sandbox', icon: I.terminal, dialog: true, run: () => chatTerminal(chat) },
    // setSandbox is the box of sandbox/settings.js.
    { label: 'Environments, sandboxes and log', sub: 'Settings › Computer', icon: I.gear, dialog: true, run: () => openSettingsAt('setSandbox') },
    { heading: 'Computers for your next message' },
    line('', 'Default', `A fresh sandbox per chat, in memory · ${NET_TEXT[envNet(null)]}`),
    ...sbxEnvs().map(e => line(e.id, envName(e), envSummary(e))),
    ...gone,
    ...(only !== null ? [{ label: `Start new chats on “${nameOf(only)}”`, run: () => useForNewChats(only) }] : []),
    { label: 'New environment', icon: I.plus, dialog: true, run: () => editEnv(null) },
    { label: 'New environment from a Git repository', icon: I.plus, dialog: true, run: () => sbxLoad().then(envFromRepo) },
  ];
  subMenu(items, { note: 'Each computer is a sandbox with files of its own. Those switched on can run the commands of your next message in this chat, and stay on until you switch them off.'
    + (onNow > 1 ? ` This server keeps at most ${sbxPerUser()} sandboxes of yours at a time.` : '') });
}
