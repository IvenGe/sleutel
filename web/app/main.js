// Starts Sleutel: loads every part, then paints the page and starts the sync.
import './core/icons.js';
import { isSmall } from './core/dom.js';
import './core/storage.js';
import './core/providers.js';
import './core/app.js';
import { S } from './core/settings.js';
import './core/vault.js';
import './core/chats.js';
import './core/save.js';
import { SYNC } from './core/sync.js';
import './ui/toast.js';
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
import { branchCommand, renderThread } from './ui/thread.js';
import { newCommand, renderAll, setPainters } from './ui/navigation.js';
import { filesEntry } from './ui/attachments.js';
import { renderChips, syncSend } from './ui/composer.js';
import { dropPrivate, paintPrivate, privateCommand } from './features/private.js';
import { projectEntry, projectPill } from './features/projects.js';
import { skillPills, skillsEntry } from './features/skills.js';
import { connectorPills, connectorsEntry } from './features/connectors.js';
import { saveTokensEntry, saveTokensPill } from './features/save-tokens.js';
import { screenshotEntry } from './features/screenshot.js';
import { maskEntry, maskPill } from './features/mask.js';
import { agentsCommand, councilEntry, councilPill } from './features/council.js';
import { paintPlan, planCommand, planEntry, planPill } from './features/plan.js';
import { createEntry, diagramCommand, imageCommand, slidesCommand } from './features/visuals.js';
import './features/voice.js';
import { promptsCommand, promptsEntry, setSlashCommands } from './features/prompts.js';
import { canvasCommand, paintCanvas } from './features/canvas.js';
import { memoryCommand } from './features/memory.js';
import { filesCommand, projectFilesEntry } from './features/kb.js';
import { readLinksEntry } from './features/links.js';
import { researchEntry, toolsNote, webPill, webSearchEntry } from './features/web.js';
import { compareCommand, compareEntry, comparePill } from './features/compare.js';
import './features/python.js';
import { costsCommand } from './features/costs.js';
import { tasksCommand } from './features/tasks.js';
import { shareCommand } from './features/shares.js';
import './sandbox/envs.js';
import './sandbox/api.js';
import './sandbox/risk.js';
import './sandbox/tool.js';
import { computerCommand, computerEntry, computerPill } from './sandbox/menu.js';
import './sandbox/editor.js';
import { terminalCommand } from './sandbox/terminal.js';
import { environmentsCommand } from './sandbox/settings.js';
import './ui/appearance.js';
import './ui/install.js';
import './ui/settings-pages.js';
import './ui/editor.js';
import { setPlusMenu } from './ui/plusmenu.js';
import { renderModes, setPills } from './ui/modes.js';
import { showUnlock } from './ui/lock.js';
import './ui/backup.js';
import { buildKeyBlocks, settingsEntry } from './ui/settings.js';
import './ui/modelmenu.js';
import { shortcutsCommand } from './ui/shortcuts.js';
import { input } from './ui/events.js';
import './testhook.js';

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
// The / commands, in the order of the list that opens in the message box.
setSlashCommands([newCommand, promptsCommand, branchCommand, shortcutsCommand, privateCommand, planCommand, agentsCommand, canvasCommand, diagramCommand, imageCommand, slidesCommand, costsCommand,
  memoryCommand, compareCommand, filesCommand, tasksCommand, shareCommand, computerCommand, environmentsCommand, terminalCommand]);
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
