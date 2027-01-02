// Agent programs (Settings › Computer): Claude Code, Codex, Gemini CLI and the like on the sandbox computer. The ones
// its environments bring and the ones Look for agent programs finds there, each with a terminal to try it in. What is
// found is kept with what Detect on Models & keys found (features/services.js).
import { $, el } from '../core/dom.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { sectionHead, settingList } from '../ui/controls.js';
import { openSettingsAt } from '../ui/settings-pages.js';
import { envById, envName } from './envs.js';
import { editEnv } from './editor.js';
import { openTerminal } from './terminal.js';
import { allHarnesses, detectHarnesses, found } from '../features/services.js';

// Look for agent programs here: whether it was asked, is asking, whether the sandbox computer could not be asked (failed:
// nothing was looked at), and what it said.
const look = { asked: false, busy: false, failed: false, note: '' };
const computerOn = () => SYNC.on() && !!(S.sandbox && S.sandbox.on);

async function detect() {
  if (look.busy) return;
  look.busy = true; look.note = computerOn() ? 'Looking on the sandbox computer…' : ''; repaintAgents();
  const h = await detectHarnesses();
  found.harnesses = h.list; Object.assign(look, { asked: true, busy: false, failed: !!h.failed });
  const n = allHarnesses().length;
  // A look that could not ask the sandbox computer says only why: nothing was looked at, so nothing was found either.
  look.note = !computerOn() ? '' : h.failed ? h.note
    : [`Found ${n ? n + ' agent program' + (n > 1 ? 's' : '') : 'no agent program'} on the sandbox computer.`, h.note].filter(Boolean).join(' ');
  repaintAgents();
}
// A program, where it is and how to try it. An environment of your own can be edited from its row; the default one has
// nothing to edit.
function row({ harness: h, env, at }) {
  const own = env && envById(env.id);
  return { key: `${h.cmd}:${env ? env.id : ''}`, name: h.name, data: { harness: h.cmd, home: 'agentsDetect' },
    detail: [`in environment “${envName(env)}”`, h.example ? `try: ${h.example} in the terminal` : '', at ? `found at ${at}` : ''].filter(Boolean).join(' · '),
    // The programs found keep the environment they were found in; the terminal finds it again by its id.
    actions: [{ label: 'Open terminal', run: () => openTerminal(env || null, null) }],
    menu: own ? [{ label: 'Edit environment', dialog: true, run: () => editEnv(own) }] : [] };
}
const empty = () => !SYNC.on() ? 'Agent programs run on the sandbox computer of your Sleutel server. Open Sleutel through its own web address to use them.'
  : !computerOn() ? 'Agent programs run on the sandbox computer. Turn the computer on above, then choose Look for agent programs.'
  : look.asked && look.failed ? 'Choose Look for agent programs again once the sandbox computer answers.'
  : look.asked ? 'No agent programs found. Add one to an environment as an npm package, then choose Look for agent programs.'
  : 'Choose Look for agent programs to see which ones the sandbox computer has.';
function fillAgents(box) {
  // The action is drawn anew with its section head; a person who used it keeps the focus on it, as does one on a
  // control of the box with an id of its own (a row's ⋯, Sandbox secrets).
  const a = document.activeElement, had = a && a.id === 'agentsDetect', back = a && box.contains(a) ? a.id : '';
  box.textContent = '';
  const list = allHarnesses();
  // The count says how many a look found: after a look that could not ask the sandbox computer nothing was looked at, so
  // the heading gives none, as before any look.
  sectionHead(box, { count: list.length || (look.asked && !look.failed ? 0 : null),
    action: { label: look.busy ? 'Looking…' : 'Look for agent programs', id: 'agentsDetect', run: detect } });
  const note = el('p', 'key-status'); note.id = 'agentsFound'; note.setAttribute('role', 'status'); note.textContent = look.note;
  const rows = settingList({ id: 'setAgents', columns: ['Agent program'], rows: list.map(row), empty: empty(), search: 'Search agent programs' });
  // Each ⋯ has an id made from its row, so that the focus finds it again when the part is drawn anew.
  rows.querySelectorAll('.pn-row[data-key]').forEach(r => { const m = r.querySelector('.row-menu'); if (m) m.id = 'agentOpts-' + r.dataset.key; });
  box.append(note, rows);
  if (list.length) {
    // A key for the program goes in as a sandbox secret: commands get it, and what the model sees shows [secret NAME].
    const k = el('p', 'sbx-note'), go = el('button', 'btn btn-small');
    go.type = 'button'; go.id = 'agentsSecrets'; go.textContent = 'Sandbox secrets'; go.addEventListener('click', () => openSettingsAt('setSecrets'));
    k.textContent = 'It needs a key of its own: add it as a sandbox secret in Settings › Passwords & keys. ';
    k.appendChild(go); box.appendChild(k);
  }
  if (had && $('agentsDetect')) $('agentsDetect').focus();
  else if (back && $(back) && (!document.activeElement || document.activeElement === document.body)) $(back).focus({ preventScroll: true });
}
// Draws the part again where it stands, and only it: after a look, and when the computer is switched on or off above it
// on the same page (its empty line says what to do next), where drawing the whole page would take the switch away from
// under the focus.
export function repaintAgents() { const b = $('setAgents'); if (b && b.isConnected) fillAgents(b); }
// Its part of Settings: a box that is filled every time its page is shown.
export const agentsSettings = { box: 'setAgents', fill: fillAgents };
