// The one write path of Settings: every change is saved the moment it is made, by the control that owns that setting,
// and the foot of the dialog says what happened: saved (with Undo), saved on this device only, refused by the browser,
// or a key that was typed and is not saved yet.
import { $, isSmall } from '../core/dom.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { openSettingsAt, repaintOpenPage } from './settings-pages.js';

const SAID = 'Changes are saved as you make them.', UNDO_MS = 10000, TYPING_MS = 400;
let last = null, full = false, footTimer = 0;
const unsaved = new Map();                // id of a field -> { label, discard(), save() }: typed, not saved yet
const bound = new Map();                  // id of a field -> its binding (bindField)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// With an account whose server cannot be reached, a change waits on this device until it can; one whose server answered
// the last round with an error (a refusal in front of it, 500 or more: SYNC.problem()) waits until it takes changes again.
const offline = () => !!SYNC.account() && (SYNC.state() === 'offline' || !navigator.onLine);
const waitsFor = () => { const p = navigator.onLine ? SYNC.problem() : null; return p && Number.isFinite(p.status) ? 'It syncs once your server takes changes again.' : 'It syncs when your server can be reached.'; };

// Writes one setting and says so in the foot. setting is { label, get, set }: label names the row ('Your name'), get
// reads the value from the settings, set writes it there (and repaints what shows it). Says whether this browser kept
// the settings: false when its storage refused the write.
export function saveSetting(setting, value) {
  const before = last && last.setting === setting ? last.before : setting.get();   // typing in one field is one step to undo
  setting.set(value);
  const kept = saveSettings();
  full = !kept; last = kept ? { setting, before, after: setting.get() } : null;
  clearTimeout(footTimer); if (last) footTimer = setTimeout(dropUndo, UNDO_MS);
  paintFoot();
  return kept;
}
// Undo writes the old value back, but only while the setting still holds the value this device gave it. The focus goes
// to the field it changed, or to Done when that field is on another page than the one shown.
function undoLast() {
  const l = last; last = null; clearTimeout(footTimer);
  if (l && same(l.setting.get(), l.after)) { l.setting.set(l.before); full = !saveSettings(); repaintOpenPage(); }
  paintFoot();
  const f = l && l.setting.el, t = f && $(f.id); (t && t.getClientRects().length ? t : $('setSave')).focus();
}
// Undo is offered no longer: its time is up, or another device's settings arrived.
export function dropUndo() { last = null; clearTimeout(footTimer); paintFoot(); }
// A save that does not go through saveSetting (a key, an address, which have no Undo): a refused write is named all the same,
// and a write that the browser kept again ends that note, as a save of a field does.
export function noteKept(kept) { if (full === !kept) return; full = !kept; paintFoot(); }
// A fresh foot when Settings opens; a key that was typed and not saved stays marked.
export function resetFoot() { last = null; full = false; clearTimeout(footTimer); paintDots(); paintFoot(); }

// Binds a field of the dialog to one setting. It shows get(); a checkbox or a select saves on change; text and numbers
// save 400 ms after typing stops, on blur, on Enter (not in a text area) and when Settings closes. Numbers are clamped
// to min and max and then show the clamped value. Esc in a field with typing that is not saved yet puts back the saved
// value; a second Esc closes Settings. parse turns the text into the value (a number field gets a whole number).
export function bindField(el, { label, get, set, parse, min, max, step }) {
  const box = el.type === 'checkbox', number = el.type === 'number', text = !box && el.tagName !== 'SELECT';
  if (number) { if (min != null) el.min = min; if (max != null) el.max = max; if (step != null) el.step = step; }
  const b = { el, label, get, set, timer: 0 };
  const read = () => {
    if (box) return el.checked;
    const v = parse ? parse(el.value) : number ? parseInt(el.value, 10) : el.value;
    if (!number) return v;
    return Number.isFinite(v) ? Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v)) : get();
  };
  b.show = () => { const v = get(); if (box) el.checked = !!v; else el.value = v ?? ''; };
  // A text field saves only what was typed in it since it last showed the setting: a field that kept the focus while
  // another device changed the setting never writes its old value back when it loses the focus.
  b.commit = show => {
    const typed = !text || b.timer !== 0; clearTimeout(b.timer); b.timer = 0;
    const v = read(); if (typed && !same(v, get())) saveSetting(b, v);
    if (show) b.show();
  };
  if (!text) el.addEventListener('change', () => b.commit(false));
  else {
    el.addEventListener('input', () => { clearTimeout(b.timer); b.timer = setTimeout(() => b.commit(false), TYPING_MS); });
    el.addEventListener('blur', () => b.commit(true));
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' && el.tagName !== 'TEXTAREA' && !e.isComposing) { e.preventDefault(); b.commit(true); }
      if (e.key === 'Escape' && b.timer) { e.preventDefault(); clearTimeout(b.timer); b.timer = 0; b.show(); }
    });
  }
  bound.set(el.id, b); b.show();
  return b;
}
// The bound fields show the settings again (on open, and when another device's settings arrived), except the one that
// has the focus and one whose typing is about to be saved.
export function paintFields() { bound.forEach(b => { if (b.el !== document.activeElement && !b.timer) b.show(); }); }
// Settings closes: what is being typed is saved first.
export function flushFields() { bound.forEach(b => { if (b.timer) b.commit(true); }); }

// A key or an address that was typed and is not saved yet: a dot on its page in the rail, and the foot says so, with
// Discard (discard() puts back the saved value) and Save key (save() keeps what was typed).
export function markUnsaved(id, label, acts = {}) { unsaved.set(id, { label, ...acts }); paintDots(); paintFoot(); }
export function clearUnsaved(id) { if (!unsaved.delete(id)) return; paintDots(); paintFoot(); }
export const isUnsaved = id => unsaved.has(id);
export const unsavedIds = () => [...unsaved.keys()];
// The names of what is typed and not saved, for the question when Settings is closed: 'OpenAI key and Gemini key'.
export function unsavedNames() { const n = [...unsaved.values()].map(u => u.label); return n.length < 3 ? n.join(' and ') : n.slice(0, -1).join(', ') + ' and ' + n.at(-1); }
export function discardUnsaved() { [...unsaved.values()].forEach(u => u.discard && u.discard()); unsaved.clear(); paintDots(); paintFoot(); }
function saveUnsaved() { [...unsaved.keys()].forEach(id => { const u = unsaved.get(id); if (u && u.save) u.save(); }); }   // one save can keep two fields
function paintDots() {
  document.querySelectorAll('#setTabs .has-unsaved').forEach(t => t.classList.remove('has-unsaved'));
  unsaved.forEach((u, id) => { const sec = $(id) && $(id).closest('.set-sec'), tab = sec && $('tab-' + sec.dataset.tab); if (tab) tab.classList.add('has-unsaved'); });
}

// The foot, from the most to the least pressing: storage full, a change just saved (with Undo), a key typed and not
// saved, and otherwise the rule. On a phone the note is short, so that the foot stays one line.
function paintFoot() {
  const note = $('setFootNote'); if (!note) return;
  const small = isSmall(); let text = SAID, acts = [];
  if (full) { text = small ? 'Not saved: storage full' : 'Not saved: browser storage is full.'; acts = ['setStorageBtn']; }
  else if (last) { text = offline() && !last.setting.local ? (small ? 'Saved on this device' : 'Saved on this device. ' + waitsFor()) : small ? 'Saved' : 'Saved: ' + last.setting.label; acts = ['setUndo']; }
  else if (unsaved.size) { const n = unsavedNames(); text = small ? (unsaved.size > 1 ? 'Unsaved keys' : 'Unsaved key') : 'Unsaved: ' + n[0].toUpperCase() + n.slice(1); acts = ['setDiscard', 'setSaveKey']; }
  // The note is a live region: every write is read out again, so it is written only when the news changes (every key
  // typed in a field paints the foot). The setting saved is part of the news, also where the words are only 'Saved'.
  const news = text + (last ? '\n' + last.setting.label : '');
  if (note.dataset.news !== news) { note.dataset.news = news; note.textContent = text; }
  const run = { setUndo: undoLast, setDiscard: discardUnsaved, setSaveKey: saveUnsaved, setStorageBtn: () => openSettingsAt('setStorage') };
  const had = document.activeElement;
  Object.entries(run).forEach(([id, fn]) => { const b = $(id); if (b) { b.hidden = !acts.includes(id); b.onclick = fn; } });
  // A button of the foot that hides while it has the focus (after Save key or Discard, or Undo whose time is up) gives
  // it to Done, so that the focus stays in the dialog where the person was.
  if (had && had.hidden && $('setFootActs').contains(had)) $('setSave').focus();
}
