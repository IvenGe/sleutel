// Skills: sets of instructions that can be switched on when they are needed.
import { I } from '../core/icons.js';
import { uid } from '../core/dom.js';
import { S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { openEditor } from '../ui/editor.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';

function editSkill(k) {
  openEditor({ title: k ? 'Edit skill' : 'New skill', saveLabel: k ? 'Save skill' : 'Create skill', values: k || {},
    fields: [{ id: 'name', label: 'Skill name', placeholder: 'For example: Meeting notes' },
      { id: 'instructions', label: 'What the model should do when this skill is on', type: 'textarea', placeholder: 'Describe the task, the steps to follow and the format of the result.', help: 'Skills that are switched on are sent along with every message.' }],
    onDelete: k ? () => { S.skills = S.skills.filter(x => x !== k); saveSettings(); renderModes(); toast('Skill deleted'); } : null,
    onSave: v => { if (!v.name) return 'Give the skill a name.'; if (!v.instructions) return 'Describe what the skill should do.'; if (k) Object.assign(k, v); else S.skills.push({ id: uid(), on: true, ...v }); saveSettings(); renderModes(); toast('Skill saved'); } });
}
// The line of the + menu that opens the list of skills. It says how many are on.
export const skillsEntry = () => { const n = S.skills.filter(k => k.on).length; return { label: 'Skills', icon: I.skill, right: n ? `${n} on` : '', menu: true, run: openSkillsMenu }; };
// Every skill that is on has a pill of its own.
export const skillPills = () => S.skills.filter(k => k.on).map(k => ({ text: k.name, title: 'Skill', remove() { k.on = false; saveSettings(); renderModes(); } }));
export function openSkillsMenu() {
  subMenu([
    ...S.skills.map(k => ({ label: k.name, icon: I.skill, checked: !!k.on, run: () => { k.on = !k.on; saveSettings(); renderModes(); openSkillsMenu(); } })),
    { heading: 'Manage' },
    { label: 'New skill', icon: I.plus, run: () => editSkill(null) },
    ...(S.skills.length ? [{ label: 'Edit a skill', icon: I.pen, right: ' ', run: () => subMenu(S.skills.map(k => ({ label: k.name, icon: I.pen, run: () => editSkill(k) }))) }] : []),
  ], { note: 'A skill is a set of instructions you can switch on when you need it.' });
}
// Its part of Settings (Tools › Skills). What it shows comes later; until then its section is left out.
export const skillsSettings = { box: 'setSkills' };
