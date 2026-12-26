// The / prompts: saved texts and commands that start with a slash.
import { I } from '../core/icons.js';
import { $, el, uid } from '../core/dom.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { saveSettings } from '../core/save.js';
import { toast, undoable } from '../ui/toast.js';
import { nowOpen } from '../ui/navigation.js';
import { autosize } from '../ui/composer.js';
import { openEditor } from '../ui/editor.js';
import { actButton } from '../ui/message.js';
import { subMenu } from '../ui/plusmenu.js';
import { setCommandLines } from '../ui/palette.js';
import { kb } from '../ui/shortcuts.js';
import { sectionHead, settingList } from '../ui/controls.js';
import { closeSettingsDialog } from '../ui/settings.js';
import { refreshPart } from '../ui/settings-pages.js';
import { dropUndo, noteKept } from '../ui/settings-save.js';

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
// is open now. Picked in the / list it finds the message box emptied; picked in + › Prompts and commands, or in the
// palette of Ctrl+K, as it was. The palette gets the same lines as the / list, the prompts first, as the settings hold
// them when it draws its lines; a prompt deleted meanwhile says so.
let commands = [];
export function setSlashCommands(list) {
  commands = list;
  setCommandLines(() => [...S.prompts.map(p => ({ kind: 'prompt', name: p.name, note: excerpt(p.text, 80), run: withPrompt(p, usePrompt, () => {}) })),
    ...commands.map(c => ({ kind: 'command', name: c.name, note: c.note, run: () => c.run(nowOpen()) }))]);
}
// A sync pull gives the settings new objects (core/sync.js), so a menu, a row or an editor that is open across one finds
// its prompt again by its id, as the settings hold it now. Gone: deleted meanwhile, on another device.
const same = p => x => x === p || (!!p.id && x.id === p.id);
const find = p => S.prompts.find(same(p));
const GONE = 'This prompt was deleted meanwhile.';
// slashQ: the word the lines were found for; another word starts on its first line, and the arrows keep the word.
let slashSel = 0, slashItems = [], slashQ = null;
// slashKeyed: a key was typed in the box, or an arrow pressed in the list, since the box got the focus; only then does Tab
// run the chosen line, so that a list that came back with the focus lets Tab go on. slashLeft: { chat, text }, the text
// the list was closed for with Esc and the id of the chat that was open then (null on the start screen). The list stays
// closed for that text in that chat, also when the focus comes back or Sleutel was locked and unlocked, until something
// is typed. In another chat it opens for that text as ever: Branch from here on a question sent so puts the text in the
// box of a new chat.
let slashKeyed = false, slashLeft = null;
// While the list is open, the message box is a combobox that controls it: aria-activedescendant names the chosen line,
// or the note that nothing was found. A list that opens again starts on its first line; a closed one keeps no lines.
const COMBO = ['role', 'aria-expanded', 'aria-controls', 'aria-autocomplete', 'aria-activedescendant'];
function slashClose() {
  const box = $('slash'); box.hidden = true; box.textContent = '';
  slashItems = []; slashSel = 0; slashQ = null; COMBO.forEach(a => $('input').removeAttribute(a));
}
// The list opens above the message box, as high as there is room for. On the start screen the box stands mid-page, and in
// a low window the room above it is small: where there is more room below the box, the list opens there.
function slashPlace() {
  const box = $('slash'), r = $('composer').getBoundingClientRect(), most = Math.min(340, innerHeight * .46);
  const above = r.top - 12, below = innerHeight - r.bottom - 12, down = above < 200 && below > above;
  box.classList.toggle('is-below', down); box.style.maxHeight = Math.max(0, Math.min(most, down ? below : above)) + 'px';
}
function slashShow() {
  const inp = $('input'); $('slash').hidden = false; slashPlace();
  inp.setAttribute('role', 'combobox'); inp.setAttribute('aria-expanded', 'true'); inp.setAttribute('aria-controls', 'slash'); inp.setAttribute('aria-autocomplete', 'list');
  inp.setAttribute('aria-activedescendant', slashItems.length ? 'slash-' + slashSel : 'slash-none');
}
// Scrolls the list just as far as a line needs to be seen (as ui/menu.js does in a menu).
function inSight(m, b) {
  if (!b) return;
  if (b.offsetTop < m.scrollTop) m.scrollTop = b.offsetTop;
  else if (b.offsetTop + b.offsetHeight > m.scrollTop + m.clientHeight) m.scrollTop = b.offsetTop + b.offsetHeight - m.clientHeight;
}
// Whether the list is open, for the shortcut that stops a reply with Esc: that key belongs to the list while it is open.
export const slashOpen = () => !$('slash').hidden;
// A text on one line, cut at n characters with an ellipsis.
const oneLine = text => text.replace(/\s+/g, ' ');
const excerpt = (text, n) => { const t = oneLine(text).trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
// The lines of the list are all { kind, name, note, pick }: the saved prompts of the user first, then the commands. A
// prompt may have the name of a command (Settings allows it); its kind tells the two lines apart.
const promptLine = p => ({ kind: 'prompt', name: p.name, note: excerpt(p.text, 80), pick: () => usePrompt(p) });
const commandLine = c => ({ kind: 'command', name: c.name, note: c.note, pick: () => { const inp = $('input'); inp.value = ''; autosize(); c.run(nowOpen()); } });
const NONE = 'No prompt or command with that name. Add your own under + › Prompts and commands.';
const allLines = () => [...S.prompts.map(promptLine), ...commands.map(commandLine)];
// The word the list is for, in small letters: the box holds a / at its start and a word, with nothing after it but spaces
// (the line runs as without them), and the list was not closed for this text in this chat with Esc. Otherwise null.
function slashWord() {
  const v = $('input').value, left = !!slashLeft && slashLeft.chat === app.currentId && slashLeft.text === v;
  const m = !left && v.match(/^\/([\p{L}\p{N}_-]*)$|^\/([\p{L}\p{N}_-]+) +$/u);
  return m ? (m[1] ?? m[2]).toLowerCase() : null;
}
// The list follows the box. Its lines are found whatever the case of the word. A line named just as the word comes
// first, so that Enter, Tab and Send run it: /plan before a prompt called planning. The sort keeps the order of the lines
// it finds alike, so the rest stays as it was, and a prompt with a command's name stays before the command.
function slashUpdate() {
  const q = slashWord();
  if (q === null) { slashClose(); return; }
  const box = $('slash'), top = q === slashQ ? box.scrollTop : 0;
  if (q !== slashQ) { slashQ = q; slashSel = 0; }
  const named = x => x.name.toLowerCase() === q;
  slashItems = allLines().filter(x => x.name.toLowerCase().startsWith(q) || (q.length > 1 && x.name.toLowerCase().includes(q))).sort((a, b) => named(b) - named(a));
  box.textContent = '';
  // Nothing found: the note is the one line of the list, which cannot be chosen; the message box names it, so that a
  // screen reader reads it out.
  if (!slashItems.length) {
    const n = el('div', 'slash-note'); n.id = 'slash-none'; n.setAttribute('role', 'option'); n.setAttribute('aria-disabled', 'true'); n.textContent = NONE;
    box.appendChild(n); slashShow(); return;
  }
  slashSel = Math.min(slashSel, slashItems.length - 1);
  slashItems.forEach((x, k) => {
    // An option of the box, which names it (aria-activedescendant), and no stop of Tab: Shift+Tab leaves the box.
    const b = el('button'); b.type = 'button'; b.tabIndex = -1; b.id = 'slash-' + k; b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(k === slashSel)); if (k === slashSel) b.classList.add('is-sel');
    const nb = el('b'); nb.textContent = '/' + x.name; const ns = el('span'); ns.textContent = x.note; b.append(nb, ns);
    // A click or a tap draws the list again from the box first, which may have changed without typing (Branch from here
    // clicked by a script): the line runs only when the box still names it, found again by its kind and its name.
    b.addEventListener('mousedown', e => { e.preventDefault(); slashUpdate(); const now = slashItems.find(y => y.kind === x.kind && y.name === x.name); if (now) slashPick(now); });
    box.appendChild(b);
  });
  slashShow();
  // The list keeps its scroll, and scrolls only as far as the chosen line needs to be seen: that is the line Enter runs.
  box.scrollTop = top; inSight(box, box.children[slashSel]);
}
// Esc closes the list, also the one that found nothing, and goes no further: a reply that is being written goes on. The
// list stays closed for the text the box holds then, in the chat that is open (Enter sends it as typed, and the next Esc
// stops that reply), until something is typed. Enter runs the chosen line; Tab does so only when a key was typed or an
// arrow pressed since the box got the focus, and goes on to the next control otherwise. Shift+Enter is a new line,
// Shift+Tab goes back, and the Enter that ends a composition (an input method) only ends it. Before one of its keys acts,
// the list is drawn again from what the box holds, which may have changed without typing: Enter never runs a line the
// box no longer shows, and when the box holds no / command any more the list closes and the key does what it does
// without it (Enter sends).
function slashKey(e) {
  if ($('slash').hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); slashLeft = { chat: app.currentId, text: $('input').value }; slashClose(); return; }
  const moves = e.key === 'ArrowDown' || e.key === 'ArrowUp', runs = (e.key === 'Enter' && !e.shiftKey && !e.isComposing) || (e.key === 'Tab' && !e.shiftKey && slashKeyed);
  if (!moves && !runs) return;
  slashUpdate();
  if (!slashItems.length) return;
  e.preventDefault(); e.stopPropagation();
  if (moves) { slashKeyed = true; slashSel = (slashSel + (e.key === 'ArrowDown' ? 1 : -1) + slashItems.length) % slashItems.length; slashUpdate(); }
  else slashPick(slashItems[slashSel]);
}
// The line Enter would run now: the list drawn again from the box first, as for a key.
const slashChosen = () => { if (slashOpen()) slashUpdate(); return slashItems[slashSel] || null; };
// The line whose name the box holds, whatever the case, the list open or not: null when the list was closed for this
// text in this chat with Esc. A prompt with a command's name comes before the command, as in the list.
const slashNamed = () => { const q = slashWord(); return q ? allLines().find(x => x.name.toLowerCase() === q) || null : null; };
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
// The list lives on the message box. It follows what is typed there, and what the box holds when it gets the focus (a
// question that Branch from here put there, a / command the box held when the focus left it), as soon as the code that
// gave it the focus is done: opening a chat gives the box the focus before the question is put in it. It takes the
// arrow keys, Enter, Tab and Esc while it is open, and closes a moment after the box loses the focus, unless the focus
// went to the list itself or is back in the box by then (a button or a dialog that gave it back, a window that was left
// and is back): the list is drawn again then, and Enter runs what it shows. What is typed undoes an Esc on the list.
export function wireSlash() {
  $('input').addEventListener('input', () => { slashLeft = null; slashKeyed = true; slashUpdate(); });
  $('input').addEventListener('focus', () => { slashKeyed = false; queueMicrotask(slashUpdate); });
  $('input').addEventListener('keydown', slashKey, true);
  $('input').addEventListener('blur', () => setTimeout(() => {
    const now = document.activeElement;
    if (now === $('input')) { if (slashOpen()) slashUpdate(); } else if (!$('slash').contains(now)) slashClose();
  }, 150));
  // Send, clicked or tapped with the list open, runs the chosen line as Enter does when the box holds just its /word, in
  // any case; any other text is sent. A slow click outlasts the moment the list waits once the box lost the focus to Send:
  // the line chosen when Send was pressed counts then. Clicked or tapped with the list closed, after the focus left the
  // box (a tap on the conversation that put the keyboard of a phone away), it runs the line whose name the box holds,
  // unless the list was closed for this text with Esc. A click with the keyboard (of detail 0) was not pressed, and leaves
  // a closed list closed: the text is sent. This runs ahead of the Send of ui/events.js, which is on the button itself; a
  // reply that is being written makes Send its Stop.
  let pressed = null;
  $('send').addEventListener('pointerdown', () => { pressed = slashChosen(); });
  $('composer').addEventListener('click', e => {
    if (!e.target.closest('#send')) return;
    const x = slashChosen() || (e.detail ? pressed || slashNamed() : null); pressed = null;
    if (x && !app.streaming && $('input').value.trim().toLowerCase() === '/' + x.name.toLowerCase()) { e.stopPropagation(); slashPick(x); }
  }, true);
  const fine = matchMedia('(hover:hover) and (pointer:fine)');
  paintStartHint(fine); fine.addEventListener('change', () => paintStartHint(fine));
}
// After a prompt was made, changed or deleted, or put back by the Undo of its delete. In Settings, as in every list
// there, that is saved as it is, and the Undo the foot still offers for an earlier change goes (it may be about this
// prompt); a delete has its own Undo, in the toast. The list is drawn anew.
function changed() {
  if (!$('settings').open) { saveSettings(); return Promise.resolve(); }
  dropUndo(); noteKept(saveSettings());
  return refreshPart('setPrompts');
}
export function editPrompt(p, init) {
  openEditor({ title: p ? 'Edit prompt' : 'New prompt', saveLabel: p ? 'Save prompt' : 'Add prompt', values: p || init || {},
    fields: [{ id: 'name', label: 'Command', placeholder: 'summarize', help: 'You start it by typing / and this word.' },
      { id: 'text', label: 'Text', type: 'textarea', placeholder: 'Summarize in 5 points:\n\n{{text}}', help: 'Words in {{double braces}} become boxes to fill in when you use the prompt.' }],
    onDelete: p ? () => deletePrompt(p) : null,
    onSave: v => {
      v.name = v.name.replace(/^\//, '').trim().toLowerCase().replace(/\s+/g, '-'); if (!v.name) return 'Give the prompt a command word.'; if (!v.text) return 'Write the text of the prompt.';
      const now = p && find(p); if (p && !now) return GONE;
      if (S.prompts.some(x => x !== now && x.name === v.name)) return 'Another prompt already uses that word.';
      if (now) Object.assign(now, v); else S.prompts.push({ id: uid(), ...v });
      changed(); toast('Prompt saved');
    } });
}
// Delete takes the prompt out at once, with Undo in the toast (ui/toast.js); the editor it came from closes. Undo puts it
// back in its place; until the delete is made (its Undo is over) the settings that go to the server keep it
// (SYNC.holdDoc). In Settings the focus goes to the prompt that takes its place in the list, or the one before, or else
// to New prompt; after Undo to the prompt's own ⋯.
function deletePrompt(p) {
  const x = find(p); if (!x) { refreshPart('setPrompts'); return GONE; }
  let at = -1, release = () => {};
  undoable('Prompt deleted', () => {
    at = S.prompts.indexOf(x);
    release = SYNC.holdDoc('settings', { path: ['prompts'], at, item: x });
    S.prompts.splice(at, 1);
    if ($('settings').open) keepFocus(homeOf(S.prompts[at] || S.prompts[at - 1]));
    changed();
  }, () => {
    if (!S.prompts.some(same(x))) S.prompts.splice(Math.min(at, S.prompts.length), 0, x);
    if ($('settings').open) keepFocus(homeOf(x));
    const drawn = changed(); release();
    return drawn;
  }, () => release());
}
// The line of the + menu that opens Prompts and commands, and the / command that does the same.
export const promptsCommand = { name: 'prompts', note: 'manage your saved prompts', run: () => openPromptsMenu() };
export const promptsEntry = () => ({ label: 'Prompts and commands', sub: 'Use one, or type / in the box', icon: I.slashIco, menu: true, run: openPromptsMenu });
// For the row under a question (a list that main.js gives to ui/message.js): keep what you wrote as a / prompt.
// The command word proposed is made of its first two words.
export const promptButton = ({ text }) => text && actButton({ icon: I.slashIco, title: 'Save as a / prompt', label: 'Save as prompt',
  run: () => editPrompt(null, { name: (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || ['prompt']).slice(0, 2).join('-').slice(0, 24), text }) });
// A prompt of a menu or a row as the settings hold it now; one deleted meanwhile says so.
const withPrompt = (p, then, back) => () => { const x = find(p); if (x) then(x); else { toast(GONE); back(); } };
// The same lines as the / list, made from the same lists, so that the menu cannot fall behind: a prompt is used as the
// list uses it, a command runs. Under them, the prompts are made and edited.
export function openPromptsMenu() {
  subMenu([
    ...(S.prompts.length ? [{ heading: 'Your prompts' }, ...S.prompts.map(p => ({ label: '/' + p.name, sub: excerpt(p.text, 60), run: withPrompt(p, usePrompt, openPromptsMenu) }))] : []),
    ...(commands.length ? [{ heading: 'Commands' }, ...commands.map(c => ({ label: '/' + c.name, sub: c.note, run: () => c.run(nowOpen()) }))] : []),
    { heading: 'Manage' },
    { label: 'New prompt', icon: I.plus, dialog: true, run: () => editPrompt(null) },
    ...(S.prompts.length ? [{ label: 'Edit a prompt', icon: I.pen, menu: true, run: openEditPromptsMenu }] : []),
  ], { note: 'Type / at the start of the message box for this list.' });
}
function openEditPromptsMenu() {
  subMenu(S.prompts.map(p => ({ label: '/' + p.name, sub: excerpt(p.text, 60), icon: I.pen, dialog: true, run: withPrompt(p, editPrompt, openPromptsMenu) })), {}, openPromptsMenu);
}

/* ---- Settings › Prompts & commands ---- */
// The ⋯ of a prompt's row, found again by its id once the list is drawn anew; its Use has an id of its own as well.
// Where the focus goes when a row goes: the ⋯ of the prompt next to it, or else New prompt.
const NEW = 'promptNew';
const homeOf = next => next ? 'promptMenu-' + next.id : NEW;
// The list is drawn anew after a change, and once more when an editor that was open over Settings closes. What was
// typed in its search stays, and so does the focus: on the control with the same id, or for a moment after a delete on
// the one that takes the place of the row that went (keepFocus).
let want = null;
const keepFocus = id => { want = { id, until: Date.now() + 3000 }; };
function redraw(box, draw) {
  const a = document.activeElement, old = box.querySelector('.list-search input'), query = old ? old.value : '';
  const had = box.contains(a) ? a.id : '', caret = old && old === a ? [old.selectionStart, old.selectionEnd] : null;
  draw();
  const search = box.querySelector('.list-search input');
  if (search && query) { search.value = query; search.dispatchEvent(new Event('input')); }
  if (search && caret) { search.focus(); search.setSelectionRange(...caret); return; }
  if (document.activeElement && document.activeElement !== document.body) return;
  const ids = [want && Date.now() < want.until ? want.id : '', had].filter(Boolean); want = null;
  const to = ids.length ? [...ids, NEW].map(id => $(id)).find(n => n && n.getClientRects().length > 0) : null;
  if (to) to.focus();
}
// Use and Run close Settings first, as a prompt goes into the message box and a command works on the chat that is open.
// They run once Settings has given the focus back (ui/dialog.js), so that the focus goes where they put it. Settings
// stays open when it asks about a key that was typed and not saved, and the answer is Keep editing. The wait for its
// close event starts once it has closed, however long that answer took: the browser sends that event a moment after
// the close, and the listener of ui/dialog.js that gives the focus back hears it first.
const fromSettings = run => async () => {
  const d = $('settings');
  await closeSettingsDialog();
  if (d.open) return;
  await new Promise(ok => { d.addEventListener('close', ok, { once: true }); setTimeout(ok, 300); });
  run();
};
function promptRow(p, next) {
  const fresh = () => find(p);
  // A row that goes while its editor or its question is open gives the focus to the row next to it (ui/dialog.js).
  return { key: p.id, name: '/' + p.name, detail: excerpt(p.text, 90), data: { home: homeOf(next) },
    actions: [{ label: 'Use', id: 'promptUse-' + p.id, ariaLabel: `Use /${p.name}`, run: fromSettings(() => { const x = fresh(); if (x) usePrompt(x); else toast(GONE); }) }],
    menu: [{ label: 'Edit', dialog: true, run: () => { const x = fresh(); if (x) editPrompt(x); else { toast(GONE); refreshPart('setPrompts'); } } },
      { label: 'Delete', danger: true, dialog: true, run: () => deletePrompt(p) }] };
}
function fillPrompts(box) {
  redraw(box, () => {
    box.textContent = '';
    // New prompt is made once, so that it keeps the focus while the list is drawn anew.
    sectionHead(box, { count: S.prompts.length });
    if (!$(NEW)) sectionHead(box, { action: { label: '+ New prompt', id: NEW, run: () => editPrompt(null) } });
    const list = settingList({ id: 'setPrompts', columns: ['Prompt'], search: 'Search prompts', rows: S.prompts.map((p, i, all) => promptRow(p, all[i + 1] || all[i - 1])),
      empty: 'No prompts yet. A prompt is a text you start by typing / and its word.' });
    list.querySelectorAll('.pn-row[data-key]').forEach(r => { const b = r.querySelector('.row-menu'); if (b) b.id = 'promptMenu-' + r.dataset.key; });
    box.appendChild(list);
  });
}
function fillCommands(box) {
  box.textContent = '';
  box.appendChild(settingList({ id: 'setCommands', columns: ['Command'], search: false,
    rows: commands.map(c => ({ key: c.name, name: '/' + c.name, detail: c.note,
      actions: [{ label: 'Run', id: 'cmdRun-' + c.name, ariaLabel: `Run /${c.name}`, run: fromSettings(() => c.run(nowOpen())) }] })) }));
}
// Its parts of Settings (Prompts & commands › Your prompts, and › Commands): the prompts with Use and their ⋯, and the
// commands of the / list, in its order, each with Run.
export const promptsSettings = { box: 'setPrompts', holds: [/^prompt(Use|Menu)-/, NEW], fill: fillPrompts };
export const commandsSettings = { box: 'setCommands', holds: [/^cmdRun-/], fill: fillCommands };
