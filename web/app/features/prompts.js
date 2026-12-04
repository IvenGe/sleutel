// The / prompts: saved texts and commands that start with a slash.
import { I } from '../core/icons.js';
import { $, el, uid } from '../core/dom.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { current } from '../core/chats.js';
import { saveChats, saveSettings } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { branchChat } from '../ui/thread.js';
import { newChat, renderAll } from '../ui/navigation.js';
import { autosize } from '../ui/composer.js';
import { openCanvas, paintCanvas } from './canvas.js';
import { openCosts } from './costs.js';
import { openEditor } from '../ui/editor.js';
import { actButton } from '../ui/message.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';
import { openShortcuts } from '../ui/shortcuts.js';

if (!Array.isArray(S.prompts)) S.prompts = [
  { id: uid(), name: 'summarize', text: 'Summarize the following text in at most 5 clear points:\n\n{{text}}' },
  { id: uid(), name: 'translate', text: 'Translate into {{language}}. Keep the tone and the formatting:\n\n{{text}}' },
  { id: uid(), name: 'email', text: 'Write an e-mail to {{to}} about {{subject}}. Tone: {{tone}}. Short and clear.' },
  { id: uid(), name: 'improve', text: 'Fix the spelling, grammar and style of this text. First give the improved text, then a short list of what you changed:\n\n{{text}}' },
  { id: uid(), name: 'explain', text: 'Explain simply, with an example: {{topic}}' },
  { id: uid(), name: 'review', text: 'Review this code. First bugs and security problems, then improvements, with the changed code as a file:\n\n{{code}}' },
  { id: uid(), name: 'minutes', text: 'Write short minutes of this meeting: decisions, action items with owner and deadline, open questions.\n\n{{notes}}' },
];
export const SLASH_BUILTIN = [
  { name: 'new', note: 'start a new chat', run: () => newChat() },
  { name: 'prompts', note: 'manage your saved prompts', run: () => openPromptsMenu() },
  { name: 'branch', note: 'copy this chat into a new one and continue there', run: () => { const c = current(); if (c && c.messages.length) branchChat(c, c.messages.length - 1); else toast('Start a chat first'); } },
  { name: 'shortcuts', note: 'show keyboard shortcuts', run: () => openShortcuts() },
  { name: 'private', note: 'start a private chat', run: () => { newChat(); app.privateNext = true; renderAll(); } },
  { name: 'plan', note: 'turn Work plan on or off', run: () => { S.planMode = !S.planMode; saveSettings(); renderModes(); toast(S.planMode ? 'Work plan on' : 'Work plan off'); } },
  { name: 'agents', note: 'turn Multi-agent on or off', run: () => { S.council.on = !S.council.on; saveSettings(); renderModes(); toast(S.council.on ? 'Multi-agent on' : 'Multi-agent off'); } },
  { name: 'canvas', note: 'open the canvas', run: () => { const c = current(); if (c && c.canvas) { c.canvas.open = true; saveChats(); paintCanvas(); } else openCanvas(c, { title: 'Untitled', kind: 'doc', text: '' }); } },
  { name: 'diagram', note: 'make a diagram', fill: 'Make a clear diagram (HTML with SVG) of: ' },
  { name: 'image', note: 'make an image', fill: 'Make an image of: ' },
  { name: 'slides', note: 'make a presentation', fill: 'Make a presentation with nicely designed slides (HTML slides) about: ' },
  { name: 'costs', note: 'show what you spent', run: () => typeof openCosts === 'function' && openCosts() },
];
let slashSel = 0, slashItems = [];
export function slashClose() { $('slash').hidden = true; slashItems = []; }
export function slashUpdate() {
  const v = $('input').value, m = v.match(/^\/([\p{L}\p{N}_-]*)$/u);
  if (!m) { slashClose(); return; }
  const q = m[1].toLowerCase();
  slashItems = [...S.prompts.map(p => ({ name: p.name, note: p.text.replace(/\s+/g, ' ').slice(0, 80), prompt: p })), ...SLASH_BUILTIN].filter(x => x.name.toLowerCase().startsWith(q) || (q.length > 1 && x.name.toLowerCase().includes(q)));
  const box = $('slash'); box.textContent = '';
  if (!slashItems.length) { const n = el('div', 'slash-note'); n.textContent = 'No prompt with that name. Add your own under + › Prompts.'; box.appendChild(n); box.hidden = false; return; }
  slashSel = Math.min(slashSel, slashItems.length - 1);
  slashItems.forEach((x, k) => { const b = el('button'); b.type = 'button'; b.setAttribute('role', 'option'); if (k === slashSel) b.classList.add('is-sel'); const nb = el('b'); nb.textContent = '/' + x.name; const ns = el('span'); ns.textContent = x.note; b.append(nb, ns); b.addEventListener('mousedown', e => { e.preventDefault(); slashPick(x); }); box.appendChild(b); });
  box.hidden = false;
}
export function slashKey(e) {
  if ($('slash').hidden || !slashItems.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); slashSel = (slashSel + (e.key === 'ArrowDown' ? 1 : -1) + slashItems.length) % slashItems.length; slashUpdate(); }
  else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); slashPick(slashItems[slashSel]); }
  else if (e.key === 'Escape') { e.preventDefault(); slashClose(); }
}
function slashPick(x) {
  const inp = $('input'); slashClose(); slashSel = 0;
  if (x.run) { inp.value = ''; autosize(); x.run(); return; }
  if (x.fill) { inp.value = x.fill; inp.focus(); autosize(); return; }
  const fields = [...new Set((x.prompt.text.match(/\{\{\s*([^}]+?)\s*\}\}/g) || []).map(f => f.replace(/[{}]/g, '').trim()))];
  const fill = v => x.prompt.text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, k) => v[k.trim()] || '');
  if (!fields.length) { inp.value = x.prompt.text; autosize(); inp.focus(); return; }
  openEditor({ title: '/' + x.name, saveLabel: 'Put in the message box', values: {},
    fields: fields.map(f => ({ id: f.replace(/[^\p{L}\p{N}_-]/gu, '_'), label: f[0].toUpperCase() + f.slice(1), type: /text|code|notes/i.test(f) ? 'textarea' : 'text' })),
    onSave: v => { const by = {}; fields.forEach(f => { by[f] = v[f.replace(/[^\p{L}\p{N}_-]/gu, '_')]; }); inp.value = fill(by); autosize(); setTimeout(() => inp.focus()); } });
}
export function editPrompt(p, init) {
  openEditor({ title: p ? 'Edit prompt' : 'New prompt', saveLabel: p ? 'Save prompt' : 'Add prompt', values: p || init || {},
    fields: [{ id: 'name', label: 'Command', placeholder: 'summarize', help: 'You start it by typing / and this word.' },
      { id: 'text', label: 'Text', type: 'textarea', placeholder: 'Summarize in 5 points:\n\n{{text}}', help: 'Words in {{double braces}} become boxes to fill in when you use the prompt.' }],
    onDelete: p ? () => { S.prompts = S.prompts.filter(x => x !== p); saveSettings(); toast('Prompt deleted'); } : null,
    onSave: v => { v.name = v.name.replace(/^\//, '').trim().toLowerCase().replace(/\s+/g, '-'); if (!v.name) return 'Give the prompt a command word.'; if (!v.text) return 'Write the text of the prompt.';
      if (S.prompts.some(x => x !== p && x.name === v.name)) return 'Another prompt already uses that word.'; if (p) Object.assign(p, v); else S.prompts.push({ id: uid(), ...v }); saveSettings(); toast('Prompt saved'); } });
}
// For the row under a question (a list that main.js gives to ui/message.js): keep what you wrote as a / prompt.
// The command word proposed is made of its first two words.
export const promptButton = ({ text }) => text && actButton({ icon: I.slashIco, title: 'Save as a / prompt', label: 'Save as prompt',
  run: () => editPrompt(null, { name: (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || ['prompt']).slice(0, 2).join('-').slice(0, 24), text }) });
export function openPromptsMenu() {
  subMenu([...S.prompts.map(p => ({ label: '/' + p.name, sub: p.text.replace(/\s+/g, ' ').slice(0, 60), icon: I.pen, run: () => editPrompt(p) })), { label: 'New prompt', icon: I.plus, run: () => editPrompt(null) }],
    { note: 'Type / at the start of the message box to use a prompt. Built in: /new, /private, /plan, /agents, /canvas, /diagram, /image, /slides, /costs, /memory, /compare, /files, /tasks, /share, /prompts, /branch, /shortcuts. Tip: the / button under your own messages saves them as a prompt.' });
}
