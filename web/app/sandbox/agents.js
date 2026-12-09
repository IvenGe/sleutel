// Agent programs (Settings › Computer): Claude Code, Codex, Gemini CLI and the like on the sandbox computer. The ones
// its environments bring and the ones Look for agent programs finds there, each with a terminal to try it in. What is
// found is kept with what Detect on Models & keys found (features/services.js).
import { $, el } from '../core/dom.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { sectionHead, settingList } from '../ui/controls.js';
import { envById, envName } from './envs.js';
import { editEnv } from './editor.js';
import { openTerminal } from './terminal.js';
import { allHarnesses, detectHarnesses, found } from '../features/services.js';

// Look for agent programs here: whether it was asked, is asking, and what it said.
const look = { asked: false, busy: false, note: '' };
const computerOn = () => SYNC.on() && !!(S.sandbox && S.sandbox.on);

async function detect() {
  if (look.busy) return;
  look.busy = true; look.note = computerOn() ? 'Looking on the sandbox computer…' : ''; repaintAgents();
  const h = await detectHarnesses();
  found.harnesses = h.list; Object.assign(look, { asked: true, busy: false });
  const n = allHarnesses().length;
  look.note = computerOn() ? [`Found ${n ? n + ' agent program' + (n > 1 ? 's' : '') : 'no agent program'} on the sandbox computer.`, h.note].filter(Boolean).join(' ') : '';
  repaintAgents();
}
// A program, where it is and how to try it. An environment of your own can be edited from its row; the default one has
// nothing to edit.
function row({ harness: h, env, at }) {
  const own = env && envById(env.id);
  return { key: `${h.cmd}:${env ? env.id : ''}`, name: h.name, data: { harness: h.cmd },
    detail: [`in environment “${envName(env)}”`, h.example ? `try: ${h.example} in the terminal` : '', at ? `found at ${at}` : ''].filter(Boolean).join(' · '),
    // The environment as the settings hold it now: the programs found keep the one they were found in.
    actions: [{ label: 'Open terminal', run: () => openTerminal(env ? envById(env.id) || env : null, null) }],
    menu: own ? [{ label: 'Edit environment', dialog: true, run: () => editEnv(own) }] : [] };
}
const empty = () => !SYNC.on() ? 'Agent programs run on the sandbox computer of your Sleutel server. Open Sleutel through its own web address to use them.'
  : !computerOn() ? 'Agent programs run on the sandbox computer. Turn the computer on above, then choose Look for agent programs.'
  : look.asked ? 'No agent programs found. Add one to an environment as an npm package, then choose Look for agent programs.'
  : 'Choose Look for agent programs to see which ones the sandbox computer has.';
function fillAgents(box) {
  // The action is drawn anew with its section head; a person who used it keeps the focus on it.
  const had = document.activeElement && document.activeElement.id === 'agentsDetect';
  box.textContent = '';
  const list = allHarnesses();
  sectionHead(box, { count: list.length || (look.asked ? 0 : null),
    action: { label: look.busy ? 'Looking…' : 'Look for agent programs', id: 'agentsDetect', run: detect } });
  const note = el('p', 'key-status'); note.id = 'agentsFound'; note.setAttribute('role', 'status'); note.textContent = look.note;
  box.append(note, settingList({ id: 'setAgents', columns: ['Agent program'], rows: list.map(row), empty: empty(), search: 'Search agent programs' }));
  if (list.length) {
    const k = el('p', 'sbx-note'); box.appendChild(k);
    k.textContent = 'It needs a key of its own, as a variable of the environment; the model can read it, so use a key with a spending limit.';
  }
  if (had && $('agentsDetect')) $('agentsDetect').focus();
}
// Draws the part again where it stands, and only it: after a look, and when the computer is switched on or off above it
// on the same page (its empty line says what to do next), where drawing the whole page would take the switch away from
// under the focus.
export function repaintAgents() { const b = $('setAgents'); if (b && b.isConnected) fillAgents(b); }
// Its part of Settings: a box that is filled every time its page is shown.
export const agentsSettings = { box: 'setAgents', fill: fillAgents };
