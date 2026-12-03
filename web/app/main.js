// Starts Sleutel: loads every part, then paints the page and starts the sync.
import './core/icons.js';
import { isSmall } from './core/dom.js';
import './core/storage.js';
import './core/providers.js';
import { app } from './core/app.js';
import { S } from './core/settings.js';
import './core/vault.js';
import { current, projectById } from './core/chats.js';
import { saveSettings } from './core/save.js';
import { SYNC } from './core/sync.js';
import { toast } from './ui/toast.js';
import './ui/menu.js';
import './ui/panel.js';
import { applyTheme, paintChrome, paintUser, setSide } from './ui/theme.js';
import './ui/steps.js';
import { ensureModel, refreshModels } from './chat/models.js';
import './chat/api.js';
import './chat/router.js';
import './chat/formats.js';
import './chat/system.js';
import './chat/send.js';
import './chat/versions.js';
import './files/libs.js';
import './files/docx.js';
import './files/pdf.js';
import './files/pptx.js';
import './files/xlsx.js';
import './files/save.js';
import './ui/markdown.js';
import { renderList } from './ui/sidebar.js';
import './ui/search.js';
import { renderThread } from './ui/thread.js';
import { renderAll, setPainters } from './ui/navigation.js';
import { filesEntry } from './ui/attachments.js';
import { renderChips, syncSend } from './ui/composer.js';
import { dropPrivate, paintPrivate } from './features/private.js';
import { projectEntry, projectPill } from './features/projects.js';
import { skillPills, skillsEntry } from './features/skills.js';
import { connectorPills, connectorsEntry } from './features/connectors.js';
import { saveTokensEntry, saveTokensPill } from './features/save-tokens.js';
import { screenshotEntry } from './features/screenshot.js';
import { maskEntry, maskPill } from './features/mask.js';
import { councilEntry, councilPill } from './features/council.js';
import { paintPlan, planEntry, planPill } from './features/plan.js';
import { createEntry } from './features/visuals.js';
import './features/voice.js';
import { promptsEntry, SLASH_BUILTIN } from './features/prompts.js';
import { paintCanvas } from './features/canvas.js';
import { openMemoryMenu } from './features/memory.js';
import { openKnowledge, projectFilesEntry } from './features/kb.js';
import { readLinksEntry } from './features/links.js';
import { researchEntry, toolsNote, webPill, webSearchEntry } from './features/web.js';
import { compareEntry, comparePill, openCompareMenu } from './features/compare.js';
import './features/python.js';
import './features/costs.js';
import { openTasks } from './features/tasks.js';
import { shareChat } from './features/shares.js';
import { envOfChat } from './sandbox/envs.js';
import './sandbox/api.js';
import './sandbox/risk.js';
import './sandbox/tool.js';
import { computerEntry, computerPill, toggleSandbox } from './sandbox/menu.js';
import './sandbox/editor.js';
import { openTerminal } from './sandbox/terminal.js';
import './sandbox/settings.js';
import './ui/appearance.js';
import './ui/install.js';
import { openSettingsTab } from './ui/settings-pages.js';
import './ui/editor.js';
import { setPlusMenu } from './ui/plusmenu.js';
import { renderModes, setPills } from './ui/modes.js';
import { showUnlock } from './ui/lock.js';
import './ui/backup.js';
import { buildKeyBlocks, settingsEntry } from './ui/settings.js';
import './ui/modelmenu.js';
import './ui/shortcuts.js';
import { input } from './ui/events.js';
import './testhook.js';

SLASH_BUILTIN.push({ name: 'memory', note: 'what Sleutel remembers about you', run: () => openMemoryMenu() },
  { name: 'compare', note: 'turn Compare models on or off', run: () => { S.compare.on = !S.compare.on; saveSettings(); renderModes(); toast(S.compare.on ? 'Compare models on' : 'Compare models off'); if (S.compare.on && !(S.compare.models || []).length) openCompareMenu(); } },
  { name: 'files', note: 'files of this project', run: () => { const c = current(), pr = projectById(c ? c.projectId : app.draftProject || app.filterProject); if (pr) openKnowledge(pr); else toast('Open a chat in a project first'); } });
SLASH_BUILTIN.push({ name: 'tasks', note: 'scheduled tasks', run: () => openTasks() }, { name: 'share', note: 'share this chat with a link', run: () => { const c = current(); if (c && !c.private) shareChat(c); else toast('Open a saved chat first'); } });
SLASH_BUILTIN.push({ name: 'computer', note: 'turn the sandbox computer on or off', run: () => toggleSandbox() }, { name: 'environments', note: 'sandbox environments and what runs on the server', run: () => openSettingsTab('auto') },
  { name: 'terminal', note: 'run commands yourself in the sandbox of this chat', run: () => openTerminal(envOfChat(current()), current()) });
// The + menu: its lines, group by group, and the note under it.
setPlusMenu({
  top: [filesEntry, screenshotEntry, createEntry, promptsEntry, projectEntry],
  tools: [skillsEntry, connectorsEntry, saveTokensEntry, planEntry, councilEntry, maskEntry, compareEntry, computerEntry, projectFilesEntry],
  web: [researchEntry, readLinksEntry, webSearchEntry],
  end: [settingsEntry],
  note: toolsNote,
});
// The pills above the message box, in the order they stand in.
setPills([projectPill, saveTokensPill, planPill, councilPill, computerPill, comparePill, maskPill, webPill, skillPills, connectorPills]);
// What is painted again when another chat is opened or the open one changes, in this order.
setPainters([dropPrivate, renderList, renderThread, renderChips, renderModes, syncSend, paintPrivate, paintPlan, paintCanvas]);

applyTheme();
paintChrome();
buildKeyBlocks();
paintUser();
ensureModel();
if (S.lock) showUnlock();
setSide(isSmall() ? true : !!S.sideClosed);
renderAll();
refreshModels();
if (!isSmall()) input.focus();
SYNC.init();
