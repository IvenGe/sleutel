// The Computer menu: switching the sandbox on and choosing the environment of a chat.
import { I } from '../core/icons.js';
import { S } from '../core/settings.js';
import { current } from '../core/chats.js';
import { saveChats, saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { toast } from '../ui/toast.js';
import { envById, envGone, envName, envNet, envOfChat, NET_TEXT, sbxEnvs, seedEnvs } from './envs.js';
import { envSummary, sbxLoad } from './api.js';
import { editEnv, envFromRepo } from './editor.js';
import { openTerminal } from './terminal.js';
import { openSettingsAt } from '../ui/settings-pages.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';

/* ---- turning it on and choosing an environment ---- */
export function toggleSandbox() {
  if (!S.sandbox.on && !SYNC.on()) { toast('The sandbox runs on the Sleutel server: open Sleutel through its own web address.'); return; }
  S.sandbox.on = !S.sandbox.on; saveSettings(); renderModes(); toast(S.sandbox.on ? 'Computer on: Sleutel can run commands in its sandbox' : 'Computer off');
}
export const computerCommand = { name: 'computer', note: 'turn the sandbox computer on or off', run: () => toggleSandbox() };
// Picking an environment counts for the chat that is open and for new chats; other chats stay where they were. It
// moves the chat: the picked one is then its only computer.
export function pickEnv(id) {
  if (!SYNC.on()) { toast('The sandbox runs on the Sleutel server: open Sleutel through its own web address.'); return; }
  const c = current(); S.sandbox.env = id; S.sandbox.on = true;
  if (c) { c.envId = id; if (Array.isArray(c.computers)) c.computers = [id]; saveChats(); }
  saveSettings(); renderModes(); toast(`Computer on, in the ${id ? '“' + envName(envById(id)) + '”' : 'default'} environment`);
}
// The line of the + menu that opens the Computer menu. With the sandbox on it names the environment of the open chat.
export const computerEntry = ({ chat }) => ({ label: 'Computer', sub: 'Sleutel runs commands in an isolated Linux sandbox', icon: I.terminal,
  right: S.sandbox.on ? (envGone(chat) ? 'Pick an environment' : envName(envOfChat(chat))) : '', menu: true, run: openComputerMenu });
// The sandbox as a pill: the environment the open chat runs in. It is greyed out as long as no command can run.
export const computerPill = ({ chat }) => {
  if (!S.sandbox.on) return;
  const env = envOfChat(chat), gone = envGone(chat);
  return { text: gone ? 'Computer: environment gone' : env ? `Computer: ${envName(env)}` : 'Computer', off: !SYNC.on() || gone,
    title: !SYNC.on() ? 'Needs the Sleutel server' : gone ? 'The environment this chat ran in no longer exists. Pick another one in the + menu under Computer; until then no command runs.' : `Sleutel can run commands in an isolated Linux sandbox${env ? ` (${envSummary(env)})` : ''}`,
    remove() { S.sandbox.on = false; saveSettings(); renderModes(); } };
};
// The Computer menu: its switch first, then what is used most (the terminal, the way to Settings), then the environments.
// They are a pick-one list that counts for this chat and for new chats, so the menu opens on the current choice. The
// switch draws the menu again, which keeps it open with the focus on that line.
export function openComputerMenu() {
  seedEnvs(); sbxLoad();
  const chat = current(), cur = envOfChat(chat);
  subMenu([
    { label: 'Computer', sub: 'Sleutel runs commands in an isolated Linux sandbox', icon: I.terminal, on: !!S.sandbox.on,
      run: () => { toggleSandbox(); openComputerMenu(); } },
    { label: 'Terminal', sub: chat ? 'Run commands yourself in the sandbox of this chat' : 'Run commands yourself in a sandbox', icon: I.terminal, dialog: true,
      run: () => openTerminal(cur, chat) },
    // setSandbox is the box of sandbox/settings.js.
    { label: 'Environments, sandboxes and log', sub: 'Settings › Computer', icon: I.gear, dialog: true, run: () => openSettingsAt('setSandbox') },
    { heading: 'Environment · for this chat and new chats' },
    { label: 'Default', sub: `A fresh sandbox per chat, in memory · ${NET_TEXT[envNet(null)]}`, checked: !cur && !envGone(chat), run: () => pickEnv('') },
    ...sbxEnvs().map(e => ({ label: envName(e), sub: envSummary(e), checked: cur === e, run: () => pickEnv(e.id) })),
    { label: 'New environment', icon: I.plus, dialog: true, run: () => editEnv(null) },
    { label: 'New environment from a Git repository', icon: I.plus, dialog: true, run: () => sbxLoad().then(envFromRepo) },
  ], { pick: true, note: 'An environment decides what a sandbox starts with and what it may reach. Your choice counts for this chat and for new chats.' });
}
