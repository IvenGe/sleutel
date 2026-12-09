// Agent programs (Settings › Computer): Claude Code, Codex, Gemini CLI and the like on the sandbox computer. The ones
// its environments bring and the ones Detect finds there, each with a terminal to try it in. What is found is kept with
// what Detect on Models & keys found (features/services.js).
import { $, el } from '../core/dom.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { pbtn } from '../ui/panel.js';
import { envName } from './envs.js';
import { openTerminal } from './terminal.js';
import { allHarnesses, detectHarnesses, found } from '../features/services.js';

// Detect here: whether it was asked, is asking, and what it said.
const look = { asked: false, busy: false, note: '' };
const computerOn = () => SYNC.on() && !!(S.sandbox && S.sandbox.on);

async function detect() {
  if (look.busy) return;
  look.busy = true; look.note = computerOn() ? 'Looking on the sandbox computer…' : ''; repaint();
  const h = await detectHarnesses();
  found.harnesses = h.list; Object.assign(look, { asked: true, busy: false });
  const n = allHarnesses().length;
  look.note = computerOn() ? [`Found ${n ? n + ' agent program' + (n > 1 ? 's' : '') : 'no agent program'} on the sandbox computer.`, h.note].filter(Boolean).join(' ') : '';
  repaint();
}
function card({ harness: h, env, at }) {
  const box = el('div', 'svc-card'), top = el('div', 'svc-top'), title = el('span', 'svc-title'), text = el('p', 'svc-text');
  box.dataset.harness = h.cmd; title.textContent = h.name; top.append(title, pbtn('Open terminal', () => openTerminal(env || null, null), 'btn btn-small'));
  text.textContent = `${at ? `${at}, ` : ''}on the sandbox computer, environment “${envName(env)}”.${h.example ? ` Try ${h.example} in the terminal; it needs its own key in the variables of the environment.` : ''}`;
  box.append(top, text);
  return box;
}
function none() {
  const p = el('p', 'svc-text');
  p.textContent = !SYNC.on() ? 'Agent programs such as Claude Code, Codex or Gemini CLI run on the sandbox computer of your Sleutel server. Open Sleutel through its own web address to use it.'
    : !computerOn() ? 'Agent programs such as Claude Code, Codex or Gemini CLI run on the sandbox computer. Turn the computer on (+ › Computer), then choose Detect.'
    : look.asked ? 'No agent program found. Add one to an environment as an npm package, for example @anthropic-ai/claude-code, @openai/codex or @google/gemini-cli, then choose Detect.'
    : 'Choose Detect to look for agent programs such as Claude Code, Codex or Gemini CLI on the sandbox computer.';
  return p;
}
function fillAgents(box) {
  box.textContent = '';
  const list = allHarnesses(), bar = el('div', 'svc-bar'), go = pbtn(look.busy ? 'Detecting…' : 'Detect', detect, 'btn btn-small');
  go.id = 'agentsDetect'; go.disabled = look.busy; bar.appendChild(go);
  const note = el('p', 'key-status'); note.id = 'agentsFound'; note.setAttribute('role', 'status'); note.textContent = look.note;
  const cards = el('div', 'svc-cards');
  if (list.length) cards.append(...list.map(card)); else cards.appendChild(none());
  box.append(bar, note, cards);
}
const repaint = () => { const b = $('setAgents'); if (b && b.isConnected) fillAgents(b); };
// Its part of Settings: a box that is filled every time its page is shown.
export const agentsSettings = { box: 'setAgents', fill: fillAgents };
