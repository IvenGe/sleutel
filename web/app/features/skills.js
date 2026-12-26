// Skills: sets of instructions that can be switched on when they are needed.
import { I } from '../core/icons.js';
import { $, uid } from '../core/dom.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { saveSettings } from '../core/save.js';
import { forgetSeen } from './mask.js';
import { afterRound, toast, undoable } from '../ui/toast.js';
import { openEditor } from '../ui/editor.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';
import { sectionHead, settingList, switchEl } from '../ui/controls.js';
import { refreshPart } from '../ui/settings-pages.js';
import { dropUndo, noteKept, saveSetting } from '../ui/settings-save.js';

// A sync pull gives the settings new objects (core/sync.js), so a menu, a row or an editor that is open across one finds
// its skill again by its id, as the settings hold it now. Gone: deleted meanwhile, on another device.
const same = k => x => x === k || (!!k.id && x.id === k.id);
const find = k => S.skills.find(same(k));
const GONE = 'This skill was deleted meanwhile.';
const BOX = 'setSkills';
// What a skill shows in a row of Settings: the first line of what it tells the model, cut to one line.
const firstLine = text => { const t = (String(text || '').split('\n').find(l => l.trim()) || '').replace(/\s+/g, ' ').trim(); return t.length > 90 ? t.slice(0, 89).trimEnd() + '…' : t; };
// A skill as it goes along with a message, one of your own texts (chat/system.js ownTexts). When it changes or goes, the
// names the privacy mask found in it go too (features/mask.js forgetSeen); changed() saves the settings that keep them.
const skillText = k => `${k.name}\n${k.instructions}`;

// After a skill was made, changed or deleted, or put back by the Undo of its delete. In Settings, as in every list there,
// that is saved as it is, and the Undo the foot still offers for an earlier change goes (it may be about this skill); a
// delete has its own Undo, in the toast. The list is drawn anew.
function changed() {
  renderModes();
  if (!$('settings').open) { saveSettings(); return Promise.resolve(); }
  dropUndo(); noteKept(saveSettings());
  return refreshPart(BOX);
}
function editSkill(k) {
  openEditor({ title: k ? 'Edit skill' : 'New skill', saveLabel: k ? 'Save skill' : 'Create skill', values: k || {},
    fields: [{ id: 'name', label: 'Skill name', placeholder: 'For example: Meeting notes' },
      { id: 'instructions', label: 'What the model should do when this skill is on', type: 'textarea', placeholder: 'Describe the task, the steps to follow and the format of the result.', help: 'Skills that are switched on are sent along with every message.' }],
    onDelete: k ? () => deleteSkill(k) : null,
    onSave: v => {
      if (!v.name) return 'Give the skill a name.'; if (!v.instructions) return 'Describe what the skill should do.';
      const now = k && find(k); if (k && !now) return GONE;
      if (now) { const was = skillText(now); Object.assign(now, v); if (skillText(now) !== was) forgetSeen([was]); } else S.skills.push({ id: uid(), on: true, ...v });
      changed(); toast('Skill saved');
    } });
}
// Delete takes the skill out at once, with Undo in the toast (ui/toast.js); the editor it came from closes. Undo puts it
// back in its place. Until the delete is made (its Undo is over) the settings that go to the server keep it
// (SYNC.holdDoc), and the names the privacy mask found in it stay; then they go, unless the merge of the round that the
// delete asks for brought it back (another device changed it meanwhile). In Settings the focus goes to the skill
// that takes its place in the list, or the one before, or else to New skill; after Undo to the skill's own ⋯.
function deleteSkill(k) {
  const x = find(k); if (!x) { refreshPart(BOX); return GONE; }
  let at = -1, release = () => {};
  undoable('Skill deleted', () => {
    at = S.skills.indexOf(x);
    release = SYNC.holdDoc('settings', { path: ['skills'], at, item: x });
    S.skills.splice(at, 1);
    if ($('settings').open) keepFocus(homeOf(S.skills[at] || S.skills[at - 1]));
    changed();
  }, () => {
    if (!S.skills.some(same(x))) S.skills.splice(Math.min(at, S.skills.length), 0, x);
    if ($('settings').open) keepFocus(homeOf(x));
    const drawn = changed(); release();
    return drawn;
  }, atOnce => {
    release();
    // The names found in it go with it, once the round its release asks for shows that it stays gone (ui/toast.js
    // afterRound): one that another device changed meanwhile comes back by the merge of the settings, with its names.
    afterRound(atOnce, how => { if (how !== 'locked' && !S.skills.some(same(x)) && forgetSeen([skillText(x)])) saveSettings(); });
  });
}
// The line of the + menu that opens the list of skills. It says how many are on.
export const skillsEntry = () => { const n = S.skills.filter(k => k.on).length; return { label: 'Skills', icon: I.skill, right: n ? `${n} on` : '', menu: true, run: openSkillsMenu }; };
// Every skill that is on has a pill of its own.
export const skillPills = () => S.skills.filter(k => k.on).map(k => ({ text: k.name, title: 'Skill', remove() { const x = find(k); if (x) x.on = false; saveSettings(); renderModes(); } }));
// A line switches its skill as the settings hold it now; one deleted meanwhile switches nothing, and the menu drawn again
// leaves it out.
const flip = k => () => { const x = find(k); if (x) { x.on = !x.on; saveSettings(); renderModes(); } openSkillsMenu(); };
export function openSkillsMenu() {
  subMenu([
    ...S.skills.map(k => ({ label: k.name, icon: I.skill, on: !!k.on, run: flip(k) })),
    { heading: 'Manage' },
    { label: 'New skill', icon: I.plus, dialog: true, run: () => editSkill(null) },
    ...(S.skills.length ? [{ label: 'Edit a skill', icon: I.pen, menu: true, run: openEditSkillsMenu }] : []),
  ], { note: 'A skill is a set of instructions you can switch on when you need it.' });
}
function openEditSkillsMenu() {
  subMenu(S.skills.map(k => ({ label: k.name, icon: I.pen, dialog: true, run: () => { const x = find(k); if (x) editSkill(x); else { toast(GONE); openSkillsMenu(); } } })), {}, openSkillsMenu);
}

/* ---- Settings › Tools › Skills ---- */
// The ⋯ of a skill's row, found again by its id once the list is drawn anew; its switch has an id of its own as well.
// Where the focus goes when a row goes: the ⋯ of the skill next to it, or else New skill.
const NEW = 'skillNew';
const menuId = k => 'skillMenu-' + k.id;
const homeOf = next => next ? menuId(next) : NEW;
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
const onSetting = k => ({ label: `Skill “${k.name}”`, el: { id: 'skillOn-' + k.id }, get: () => !!(find(k) || {}).on,
  set: v => { const x = find(k); if (x) x.on = !!v; renderModes(); } });
function skillRow(k, next) {
  const on = switchEl({ id: 'skillOn-' + k.id, checked: !!k.on, label: k.name,
    onChange: v => { if (find(k)) saveSetting(onSetting(k), v); else { toast(GONE); refreshPart(BOX); } } });
  // A row that goes while its editor or its question is open gives the focus to the row next to it (ui/dialog.js).
  return { key: k.id, name: k.name, detail: firstLine(k.instructions), data: { home: homeOf(next) }, actions: [on],
    menu: [{ label: 'Edit', dialog: true, run: () => { const x = find(k); if (x) editSkill(x); else { toast(GONE); refreshPart(BOX); } } },
      { label: 'Delete', danger: true, dialog: true, run: () => deleteSkill(k) }] };
}
function fillSkills(box) {
  redraw(box, () => {
    box.textContent = '';
    // New skill is made once, so that it keeps the focus while the list is drawn anew.
    sectionHead(box, { count: S.skills.length });
    if (!$(NEW)) sectionHead(box, { action: { label: '+ New skill', id: NEW, run: () => editSkill(null) } });
    const list = settingList({ id: BOX, columns: ['Skill'], search: 'Search skills', rows: S.skills.map((k, i, all) => skillRow(k, all[i + 1] || all[i - 1])),
      empty: 'No skills yet. A skill is a set of instructions you can switch on when you need it.' });
    list.querySelectorAll('.pn-row[data-key]').forEach(r => { const b = r.querySelector('.row-menu'); if (b) b.id = 'skillMenu-' + r.dataset.key; });
    box.appendChild(list);
  });
}
// Its part of Settings (Tools › Skills): every skill with its switch, the same as in + › Skills, and its ⋯.
export const skillsSettings = { box: BOX, holds: [/^skill(On|Menu)-/, NEW], fill: fillSkills };
