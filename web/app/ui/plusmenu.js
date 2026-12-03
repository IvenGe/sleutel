// The + menu next to the message box.
import { I } from '../core/icons.js';
import { $ } from '../core/dom.js';
import { toolsOk } from '../core/providers.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { current, projectById } from '../core/chats.js';
import { saveSettings } from '../core/save.js';
import { toast } from './toast.js';
import { openMenu } from './menu.js';
import { openProjectMenu } from '../features/projects.js';
import { openSkillsMenu } from '../features/skills.js';
import { openConnectorsMenu } from '../features/connectors.js';
import { openSaveMenu } from '../features/save-tokens.js';
import { takeScreenshot } from '../features/screenshot.js';
import { openMaskMenu } from '../features/mask.js';
import { openCouncilMenu } from '../features/council.js';
import { openPlanMenu } from '../features/plan.js';
import { openCreateMenu } from '../features/visuals.js';
import { openPromptsMenu } from '../features/prompts.js';
import { openKnowledge } from '../features/kb.js';
import { openCompareMenu } from '../features/compare.js';
import { envGone, envName, envOfChat } from '../sandbox/envs.js';
import { openComputerMenu } from '../sandbox/menu.js';
import { renderModes } from './modes.js';
import { openSettings } from './settings.js';

const onMark = on => on ? `<span class="toggle-on">${I.check}</span>` : '';
export function subMenu(items, opts) { openMenu($('attach'), [{ label: 'Back', icon: I.back, run: openPlusMenu }, ...items], opts); }
export function openPlusMenu() {
  const c = current(), pr = projectById(c ? c.projectId : app.draftProject || app.filterProject);
  const nSkills = S.skills.filter(k => k.on).length, nConn = S.connectors.filter(k => k.on).length;
  const items = [
    { label: 'Add files or photos', icon: I.clip, kbd: /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘U' : 'Ctrl+U', run: () => $('file').click() },
    ...(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia ? [{ label: 'Take a screenshot', icon: I.camera, run: takeScreenshot }] : []),
    { label: 'Create', sub: 'Diagrams, presentations, images, charts and more', icon: I.spark, run: openCreateMenu },
    { label: 'Prompts', sub: 'Your own commands, type / in the box', icon: I.slashIco, run: openPromptsMenu },
    { label: 'Add to project', icon: I.folder, right: pr ? pr.name : '', run: openProjectMenu },
    { heading: 'Tools' },
    { label: 'Skills', icon: I.skill, right: nSkills ? `${nSkills} on` : ' ', run: openSkillsMenu },
    { label: 'Connectors', icon: I.plug, right: nConn ? `${nConn} on` : ' ', run: openConnectorsMenu },
    { label: 'Save tokens', sub: 'Your local model answers first', icon: I.leaf, right: S.saveTokens ? 'On' : ' ', run: openSaveMenu },
    { label: 'Work plan', sub: 'Big tasks are split into steps and done one by one', icon: I.list, right: S.planMode ? 'On' : ' ', run: openPlanMenu },
    { label: 'Multi-agent', sub: 'Several agents discuss, then one answer', icon: I.agents, right: S.council.on ? 'On' : ' ', run: openCouncilMenu },
    { label: 'Privacy mask', sub: 'Cloud models see ⟦NAME-1⟧ instead of real names', icon: I.shield, right: S.mask.on ? 'On' : ' ', run: openMaskMenu },
    { label: 'Compare models', sub: 'Answers from 2 or 3 models side by side', icon: I.cols, right: S.compare.on ? 'On' : ' ', run: openCompareMenu },
    { label: 'Computer', sub: 'Sleutel runs commands in an isolated Linux sandbox', icon: I.terminal, right: S.sandbox.on ? (envGone(c) ? 'Pick an environment' : envName(envOfChat(c))) : ' ', run: openComputerMenu },
    ...(pr ? [{ label: 'Project files', sub: `Files Sleutel searches in ${pr.name}`, icon: I.doc, right: pr.kb && pr.kb.length ? String(pr.kb.length) : ' ', run: () => openKnowledge(pr) }] : []),
    { heading: 'Web' },
    { label: 'Research', sub: 'Many searches, then a report with sources', icon: I.research, checked: !!S.research, run: () => { S.research = !S.research; saveSettings(); renderModes(); } },
    { label: 'Read links', sub: 'Pages you paste a link to are read for the model', icon: I.link, checked: S.readLinks !== false, run: () => { S.readLinks = S.readLinks === false; saveSettings(); toast(S.readLinks ? 'Links are read' : 'Links are not read'); } },
    { label: 'Web search', icon: I.globe, checked: !!S.webSearch || !!S.research, run: () => { const on = S.webSearch || S.research; S.webSearch = !on; if (on) S.research = false; saveSettings(); renderModes(); } },
    { heading: ' ' },
    { label: 'Settings', sub: 'Memory, usage and costs, appearance, voice, scheduled tasks', icon: I.gear, run: () => openSettings() },
  ];
  openMenu($('attach'), items, toolsOk(S.provider) ? {} : { note: 'Web search, research and connectors work with Claude and OpenAI models. Skills and projects work with every model.' });
}
