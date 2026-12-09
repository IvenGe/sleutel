// The / prompts: saved texts and commands that start with a slash.
import { I } from '../core/icons.js';
import { $, el, uid } from '../core/dom.js';
import { S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { nowOpen } from '../ui/navigation.js';
import { autosize } from '../ui/composer.js';
import { openEditor } from '../ui/editor.js';
import { actButton } from '../ui/message.js';
import { subMenu } from '../ui/plusmenu.js';
import { kb } from '../ui/shortcuts.js';

if (!Array.isArray(S.prompts)) S.prompts = [
  { id: uid(), name: 'summarize', text: 'Summarize the following text in at most 5 clear points:\n\n{{text}}' },
  { id: uid(), name: 'translate', text: 'Translate into {{language}}. Keep the tone and the formatting:\n\n{{text}}' },
  { id: uid(), name: 'email', text: 'Write an e-mail to {{to}} about {{subject}}. Tone: {{tone}}. Short and clear.' },
  { id: uid(), name: 'improve', text: 'Fix the spelling, grammar and style of this text. First give the improved text, then a short list of what you changed:\n\n{{text}}' },
  { id: uid(), name: 'explain', text: 'Explain simply, with an example: {{topic}}' },
  { id: uid(), name: 'review', text: 'Review this code. First bugs and security problems, then improvements, with the changed code as a file:\n\n{{code}}' },
  { id: uid(), name: 'minutes', text: 'Write short minutes of this meeting: decisions, action items with owner and deadline, open questions.\n\n{{notes}}' },
];
// Which commands there are comes from main.js, in the order of the list. A command is { name, note, run }: run gets what
// is open now. Picked in the / list it finds the message box emptied; picked in + › Prompts and commands, as it was.
let commands = [];
export function setSlashCommands(list) { commands = list; }
let slashSel = 0, slashItems = [];
// While the list is open, the message box is a combobox that controls it: aria-activedescendant names the chosen line.
// A list that opens again starts on its first line; a closed one keeps no lines.
const COMBO = ['role', 'aria-expanded', 'aria-controls', 'aria-autocomplete', 'aria-activedescendant'];
function slashClose() { const box = $('slash'); box.hidden = true; box.textContent = ''; slashItems = []; slashSel = 0; COMBO.forEach(a => $('input').removeAttribute(a)); }
function slashShow() {
  const inp = $('input'); $('slash').hidden = false;
  inp.setAttribute('role', 'combobox'); inp.setAttribute('aria-expanded', 'true'); inp.setAttribute('aria-controls', 'slash'); inp.setAttribute('aria-autocomplete', 'list');
  if (slashItems.length) inp.setAttribute('aria-activedescendant', 'slash-' + slashSel); else inp.removeAttribute('aria-activedescendant');
}
// Whether the list is open, for the shortcut that stops a reply with Esc: that key belongs to the list while it is open.
export const slashOpen = () => !$('slash').hidden;
// A text on one line. In the menus below it is cut at n characters with an ellipsis; the / list keeps its plain cut.
const oneLine = text => text.replace(/\s+/g, ' ');
const excerpt = (text, n) => { const t = oneLine(text).trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
// The lines of the list are all { name, note, pick }: the saved prompts of the user first, then the commands.
const promptLine = p => ({ name: p.name, note: oneLine(p.text).slice(0, 80), pick: () => usePrompt(p) });
const commandLine = c => ({ name: c.name, note: c.note, pick: () => { const inp = $('input'); inp.value = ''; autosize(); c.run(nowOpen()); } });
function slashUpdate() {
  const v = $('input').value, m = v.match(/^\/([\p{L}\p{N}_-]*)$/u);
  if (!m) { slashClose(); return; }
  const q = m[1].toLowerCase();
  slashItems = [...S.prompts.map(promptLine), ...commands.map(commandLine)].filter(x => x.name.toLowerCase().startsWith(q) || (q.length > 1 && x.name.toLowerCase().includes(q)));
  const box = $('slash'); box.textContent = '';
  if (!slashItems.length) { const n = el('div', 'slash-note'); n.textContent = 'No prompt or command with that name. Add your own under + › Prompts and commands.'; box.appendChild(n); slashShow(); return; }
  slashSel = Math.min(slashSel, slashItems.length - 1);
  slashItems.forEach((x, k) => {
    const b = el('button'); b.type = 'button'; b.id = 'slash-' + k; b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(k === slashSel)); if (k === slashSel) b.classList.add('is-sel');
    const nb = el('b'); nb.textContent = '/' + x.name; const ns = el('span'); ns.textContent = x.note; b.append(nb, ns);
    b.addEventListener('mousedown', e => { e.preventDefault(); slashPick(x); }); box.appendChild(b);
  });
  slashShow();
}
// Esc closes the list, also the one that found nothing, and goes no further: a reply that is being written goes on.
function slashKey(e) {
  if ($('slash').hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); slashClose(); return; }
  if (!slashItems.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); slashSel = (slashSel + (e.key === 'ArrowDown' ? 1 : -1) + slashItems.length) % slashItems.length; slashUpdate(); }
  else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); slashPick(slashItems[slashSel]); }
}
function slashPick(x) { slashClose(); x.pick(); }
// A saved prompt goes into the message box. Words in double braces are asked for first; the box stays as it was when that
// form is closed without them. What the box held, other than the /word that found the prompt, is kept: it fills the
// prompt's first box for a text, code or notes, or else it follows the prompt.
function usePrompt(p) {
  const inp = $('input'), had = inp.value.trim(), draft = /^\/[\p{L}\p{N}_-]*$/u.test(had) ? '' : had;
  const fields = [...new Set((p.text.match(/\{\{\s*([^}]+?)\s*\}\}/g) || []).map(f => f.replace(/[{}]/g, '').trim()))];
  const fill = v => p.text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, k) => v[k.trim()] || '');
  const idOf = f => f.replace(/[^\p{L}\p{N}_-]/gu, '_'), long = f => /text|code|notes/i.test(f), into = draft ? fields.find(long) : null;
  const after = draft && !into ? '\n\n' + draft : '';
  if (!fields.length) { inp.value = p.text + after; autosize(); inp.focus(); return; }
  openEditor({ title: '/' + p.name, saveLabel: 'Put in the message box', values: into ? { [idOf(into)]: draft } : {},
    fields: fields.map(f => ({ id: idOf(f), label: f[0].toUpperCase() + f.slice(1), type: long(f) ? 'textarea' : 'text' })),
    onSave: v => { const by = {}; fields.forEach(f => { by[f] = v[idOf(f)]; }); inp.value = fill(by) + after; autosize(); setTimeout(() => inp.focus()); } });
}
// The hint under the message box on the start screen (the page shows it only there). Only a pointer that can hover comes
// with a keyboard, mostly, so only then does it name the key that shows the shortcuts: the one that works from the message
// box, where the focus is on that screen (? there is only a question mark), written as the list of shortcuts writes it.
function paintStartHint(fine) {
  const h = $('startHint'); if (!h) return;
  h.textContent = 'Type / for your prompts and commands.' + (fine.matches ? ` Press ${kb('Ctrl+/')} for shortcuts.` : ''); h.hidden = false;
}
// The list lives on the message box. It follows what is typed there, takes the arrow keys, Enter, Tab and Esc while it is
// open, and closes a moment after the box loses the focus, unless the focus went to the list itself.
export function wireSlash() {
  $('input').addEventListener('input', slashUpdate);
  $('input').addEventListener('keydown', slashKey, true);
  $('input').addEventListener('blur', () => setTimeout(() => { if (!$('slash').contains(document.activeElement)) slashClose(); }, 150));
  const fine = matchMedia('(hover:hover) and (pointer:fine)');
  paintStartHint(fine); fine.addEventListener('change', () => paintStartHint(fine));
}
export function editPrompt(p, init) {
  openEditor({ title: p ? 'Edit prompt' : 'New prompt', saveLabel: p ? 'Save prompt' : 'Add prompt', values: p || init || {},
    fields: [{ id: 'name', label: 'Command', placeholder: 'summarize', help: 'You start it by typing / and this word.' },
      { id: 'text', label: 'Text', type: 'textarea', placeholder: 'Summarize in 5 points:\n\n{{text}}', help: 'Words in {{double braces}} become boxes to fill in when you use the prompt.' }],
    onDelete: p ? () => { S.prompts = S.prompts.filter(x => x !== p); saveSettings(); toast('Prompt deleted'); } : null,
    onSave: v => { v.name = v.name.replace(/^\//, '').trim().toLowerCase().replace(/\s+/g, '-'); if (!v.name) return 'Give the prompt a command word.'; if (!v.text) return 'Write the text of the prompt.';
      if (S.prompts.some(x => x !== p && x.name === v.name)) return 'Another prompt already uses that word.'; if (p) Object.assign(p, v); else S.prompts.push({ id: uid(), ...v }); saveSettings(); toast('Prompt saved'); } });
}
// The line of the + menu that opens Prompts and commands, and the / command that does the same.
export const promptsCommand = { name: 'prompts', note: 'manage your saved prompts', run: () => openPromptsMenu() };
export const promptsEntry = () => ({ label: 'Prompts and commands', sub: 'Use one, or type / in the box', icon: I.slashIco, menu: true, run: openPromptsMenu });
// For the row under a question (a list that main.js gives to ui/message.js): keep what you wrote as a / prompt.
// The command word proposed is made of its first two words.
export const promptButton = ({ text }) => text && actButton({ icon: I.slashIco, title: 'Save as a / prompt', label: 'Save as prompt',
  run: () => editPrompt(null, { name: (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || ['prompt']).slice(0, 2).join('-').slice(0, 24), text }) });
// The same lines as the / list, made from the same lists, so that the menu cannot fall behind: a prompt is used as the
// list uses it, a command runs. Under them, the prompts are made and edited.
export function openPromptsMenu() {
  subMenu([
    ...(S.prompts.length ? [{ heading: 'Your prompts' }, ...S.prompts.map(p => ({ label: '/' + p.name, sub: excerpt(p.text, 60), run: () => usePrompt(p) }))] : []),
    ...(commands.length ? [{ heading: 'Commands' }, ...commands.map(c => ({ label: '/' + c.name, sub: c.note, run: () => c.run(nowOpen()) }))] : []),
    { heading: 'Manage' },
    { label: 'New prompt', icon: I.plus, dialog: true, run: () => editPrompt(null) },
    ...(S.prompts.length ? [{ label: 'Edit a prompt', icon: I.pen, menu: true, run: openEditPromptsMenu }] : []),
  ], { note: 'Type / at the start of the message box for this list.' });
}
function openEditPromptsMenu() {
  subMenu(S.prompts.map(p => ({ label: '/' + p.name, sub: excerpt(p.text, 60), icon: I.pen, dialog: true, run: () => editPrompt(p) })), {}, openPromptsMenu);
}
// Its parts of Settings (Prompts & commands › Your prompts, and › Commands). What they show comes later; until then
// their sections are left out.
export const promptsSettings = { box: 'setPrompts' };
export const commandsSettings = { box: 'setCommands' };
