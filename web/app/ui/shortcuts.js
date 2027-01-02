// Keyboard shortcuts, and the lists that show them: the panel of Ctrl+/ and ?, and Settings › Prompts & commands.
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { answerOf, current } from '../core/chats.js';
import { toast, undoNow } from './toast.js';
import { closeMenu, menuEl } from './menu.js';
import { openPanel } from './panel.js';
import { setSide } from './theme.js';
import { openPalette } from './palette.js';
import { findHere, findOpen, findStep } from './findbar.js';
import { editMessage } from './versions.js';
import { copyRich } from '../files/save.js';
import { proseHtml } from './markdown.js';
import { stepQuestion, toBottom } from './thread.js';
import { newChat } from './navigation.js';
import { openSettingsHome } from './settings.js';
import { settingRow } from './controls.js';
import { enterSends } from './composer.js';

/* ---- keyboard shortcuts ---- */
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
// On a Mac the keys are written as a Mac writes them, in its order: ⌃ before ⌥ before ⇧ before ⌘ (Ctrl+Shift+O is ⇧⌘O).
// Control is a key that stays Control on a Mac (Quote: ⌃⇧Q, as ⌘⇧Q signs out of the system); elsewhere it reads Ctrl.
const MAC = [['Control', '⌃'], ['Alt', '⌥'], ['Shift', '⇧'], ['Ctrl', '⌘']];
export const kb = s => IS_MAC ? s.replace(/(?:(?:Control|Ctrl|Shift|Alt)\+)+/g, m => MAC.filter(([k]) => m.includes(k + '+')).map(([, c]) => c).join('')) : s.replace(/Control\+/g, 'Ctrl+');
// The keys that paste a long text into the message box as text, not as an attachment (ui/events.js): ⌥⇧⌘V on a Mac
// (Paste and Match Style), Ctrl+Shift+V elsewhere.
export const PLAIN_PASTE = IS_MAC ? 'Ctrl+Alt+Shift+V' : 'Ctrl+Shift+V';
// What a shortcut does, with where or when it works in brackets after it, and its keys: each key in square brackets, and
// "or" between two. The column of keys holds nothing else, so that it never wraps a word under a key. Send and New line
// follow what Enter does on this device (ui/composer.js enterSends), as the list is drawn.
const SHORTCUTS = () => [
  ['New chat', '[Ctrl+Shift+O]'],
  ['Search chats, actions and settings', '[Ctrl+K]'],
  ['Find in the open chat (press again for the browser’s own find)', '[Ctrl+F]'],
  ['Show or hide the sidebar', '[Ctrl+B]'],
  ['Attach files', '[Ctrl+U]'],
  ['Copy the last reply', '[Ctrl+Shift+;]'],
  ['Edit your last message', '[Ctrl+Shift+E]'],
  ['Quote the text selected in a reply in your message', '[Control+Shift+Q]'],
  ['Undo a delete (while it says Undo)', '[Ctrl+Z]'],
  ['Jump to the latest message', '[Ctrl+End]'],
  ['Go to the previous or next of your questions (outside the message box, or while it is empty)', '[Alt+↑] or [Alt+↓]'],
  ['Stop the reply that is being written (in the message box)', '[Esc]'],
  ...(enterSends() ? [['Send', '[Enter] or [Ctrl+Enter]'], ['New line', '[Shift+Enter]']] : [['Send', '[Ctrl+Enter]'], ['New line', '[Enter] or [Shift+Enter]']]),
  ['Paste a long text into the message box instead of as an attachment', `[${PLAIN_PASTE}]`],
  ['Prompts and commands (at the start of the message box)', '[/]'],
  ['This list', '[Ctrl+/] or [?]'],
  ['Open Settings', '[Ctrl+,]'],
  ['Open the menu of a chat or project', '[Shift+F10] or [Menu]'],
  // The keys of the list of chats (ui/sidebar.js), which nothing else on the screen names.
  ['Go to the chat or project above or below (in the list of chats)', '[↑] or [↓]'],
  ['Rename a chat (in the list of chats)', '[F2]'],
  ['Delete a chat or project (in the list of chats)', '[Delete]'],
];
function keysEl(keys) {
  const s = el('span', 'kbd-keys');
  keys.split(/(\[[^\]]+\])/).filter(Boolean).forEach(p => {
    if (p[0] !== '[') { s.append(p); return; }
    const k = el('kbd'); k.textContent = kb(p.slice(1, -1)); s.appendChild(k);
  });
  return s;
}
// Under the list: the buttons under a message. Only a pointer that can hover shows them by pointing at a message; on a
// touch screen they are always there.
const note = () => 'The buttons under a message copy, edit, branch into a new chat, save as a / prompt, read aloud and download.'
  + (matchMedia('(hover:hover)').matches ? ' Point at a message to see them.' : '');
export function openShortcuts() {
  openPanel('Keyboard shortcuts', body => {
    const g = el('div', 'kbd-list');
    SHORTCUTS().forEach(([what, keys]) => { const b = el('span'); b.textContent = what; g.append(keysEl(keys), b); });
    const p = el('p', 'help'); p.textContent = note();
    body.append(g, p);
  });
}
export const shortcutsCommand = { name: 'shortcuts', note: 'show keyboard shortcuts', run: () => openShortcuts() };
const typing = t => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const emptyBox = t => !!t && t.id === 'input' && !t.value;
// A field where Ctrl+Z undoes typing: a switch or a checkbox is none.
const editsText = t => !!t && (t.isContentEditable || t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|reset|range|color|file|image)$/i.test(t.type)));
// The Stop beside the line above the steps of a discussion (ui/steps.js).
const isStop = t => !!t && !!t.classList && t.classList.contains('step-stop');
// Whether a list that takes Esc itself is open on the message box (the / list): main.js hands it over with wireShortcuts.
let listOpen = () => false;
// A dialog that is open keeps the keys that would act behind it: a new chat would leave its form, or the file it is
// about, behind. Those keys then do nothing, also not what the browser would do with them. A menu that is open goes
// before Settings opens: left open behind it, it would take the first Esc, which closes nothing that can be seen
// (ui/events.js), and the focus would not come back to its button. Ctrl+, opens Settings where the gear does: at the
// key field of Anthropic as long as no service is ready (openSettingsHome), so that a first visit starts there. Ctrl+Z
// is the Undo of the toast after a delete (ui/toast.js), also in a dialog such as Settings, where the delete was made;
// in a text field it stays the field's own. Ctrl+K opens the palette (ui/palette.js), after a menu that is open has
// closed, as Ctrl+, does; the palette's last line goes to the search box of the list, where Ctrl+K went before. Ctrl+F
// is Find in the open chat (ui/findbar.js) where a chat with messages is open and no dialog is: the browser's own find
// where there is nothing of Sleutel's to look in (Settings, the palette, the start screen), and at a second Ctrl+F in
// the box of Find. While Find is open, F3 and Ctrl+G go to the next match, with Shift to the one before. On a Mac those
// are ⌘F and ⌘G alone: Ctrl+F moves the cursor of a text field there, and ⌃⌘F is full screen.
function onKey(e) {
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), dlg = !!document.querySelector('dialog[open]');
  const fmod = IS_MAC ? e.metaKey && !e.ctrlKey : mod;
  if (mod && !e.shiftKey && !e.altKey && k === 'z' && !editsText(e.target) && undoNow()) e.preventDefault();
  else if (mod && e.shiftKey && k === 'o') { e.preventDefault(); if (!dlg) newChat(); }
  else if (mod && !e.shiftKey && !e.altKey && e.key === ',') { e.preventDefault(); if (!dlg) { if (menuEl) closeMenu(); openSettingsHome(); } }
  else if (mod && !e.shiftKey && k === 'u' && !dlg) { e.preventDefault(); $('file').click(); }
  else if (fmod && !e.shiftKey && !e.altKey && k === 'f') { if (!dlg && findHere()) e.preventDefault(); }
  else if (((e.key === 'F3' && !mod) || (fmod && k === 'g')) && !e.altKey && !dlg && findOpen()) { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
  else if (mod && !e.shiftKey && k === 'k') { e.preventDefault(); if (!dlg) { if (menuEl) closeMenu(); openPalette(); } }
  else if (mod && !e.shiftKey && !e.altKey && k === 'b' && !dlg) { e.preventDefault(); setSide(!$('app').classList.contains('side-closed')); }
  else if (mod && e.shiftKey && (e.key === ';' || e.key === ':' || e.code === 'Semicolon') && !dlg) {
    // As Copy reply under it: the Markdown and, where the reply is drawn in the thread, its HTML (ui/markdown.js proseHtml).
    e.preventDefault(); const c = current(), m = c && [...c.messages].reverse().find(x => x.role === 'assistant' && !x.pending && answerOf(x));
    const th = $('thread'), box = m && th.dataset.chat === c.id ? th.children[c.messages.indexOf(m)] : null;
    if (m) copyRich(answerOf(m), proseHtml(box && box._prose)).then(() => toast('Last reply copied')); else toast('No reply to copy yet');
  }
  else if (mod && e.shiftKey && k === 'e' && !dlg) {
    const c = current(); if (!c) return; let i = c.messages.length - 1; while (i >= 0 && (c.messages[i].role !== 'user' || c.messages[i].planStep)) i--;
    if (i < 0) return; e.preventDefault(); const boxes = $('thread').children; if (boxes[i]) { boxes[i].scrollIntoView({ block: 'center' }); editMessage(c, i, boxes[i]); }
  }
  else if (mod && e.key === 'End' && !typing(e.target)) { e.preventDefault(); toBottom(); }
  // Alt+↑ and Alt+↓ (Option on a Mac) go to the question before or after the top of the conversation; in a field that
  // takes text they move its cursor, as they always did, and a menu or a dialog that is open keeps them. The message box
  // has the focus once a chat opens or a message went: while it is empty there is no cursor for them to move, so they
  // step from there too (not while a word is being composed).
  else if (e.altKey && !mod && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !dlg && !menuEl && !e.isComposing && (!typing(e.target) || emptyBox(e.target))) {
    if (stepQuestion(e.key === 'ArrowUp' ? -1 : 1)) e.preventDefault();
  }
  else if (mod && e.key === '/' && !dlg) { e.preventDefault(); openShortcuts(); }
  else if (e.key === '?' && !mod && !typing(e.target) && !dlg) { e.preventDefault(); openShortcuts(); }
  // Esc stops a reply from the message box, and from the Stop above a discussion, whose title says so: the reply of the
  // chat that is open (core/app.js replyHere), never one that is being written in another chat.
  else if (e.key === 'Escape' && (e.target === $('input') || isStop(e.target)) && app.streaming && app.streaming.chatId === app.currentId && !listOpen() && !dlg && !menuEl) {
    e.preventDefault(); app.streaming.controller.abort();
  }
}
export function wireShortcuts(isListOpen = listOpen) { listOpen = isListOpen; document.addEventListener('keydown', onKey); }
// Its part of Settings (Prompts & commands › Keyboard shortcuts): a row for each shortcut, with the same words and keys
// as the panel, and the same note under them.
function fillKeys(box) {
  box.textContent = '';
  SHORTCUTS().forEach(([what, keys]) => box.appendChild(settingRow({ name: what, control: keysEl(keys) }).row));
  const p = el('p', 'set-section-desc kbd-note'); p.textContent = note(); box.appendChild(p);
}
export const shortcutsSettings = { box: 'setKeys', fill: fillKeys };
