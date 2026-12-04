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
import './ui/sidebar.js';
import './ui/search.js';
import './ui/thread.js';
import { renderAll } from './ui/navigation.js';
import './ui/attachments.js';
import './ui/composer.js';
import './features/private.js';
import './features/projects.js';
import './features/skills.js';
import './features/connectors.js';
import './features/save-tokens.js';
import './features/screenshot.js';
import './features/mask.js';
import './features/council.js';
import './features/plan.js';
import './features/visuals.js';
import './features/voice.js';
import { SLASH_BUILTIN } from './features/prompts.js';
import './features/canvas.js';
import { openMemoryMenu } from './features/memory.js';
import { openKnowledge } from './features/kb.js';
import './features/links.js';
import { openCompareMenu } from './features/compare.js';
import './features/python.js';
import './features/costs.js';
import { openTasks } from './features/tasks.js';
import { shareChat } from './features/shares.js';
import { envOfChat } from './sandbox/envs.js';
import './sandbox/api.js';
import './sandbox/risk.js';
import './sandbox/tool.js';
import { toggleSandbox } from './sandbox/menu.js';
import './sandbox/editor.js';
import { openTerminal } from './sandbox/terminal.js';
import './sandbox/settings.js';
import './ui/appearance.js';
import './ui/install.js';
import { openSettingsTab } from './ui/settings-pages.js';
import './ui/editor.js';
import './ui/plusmenu.js';
import { renderModes } from './ui/modes.js';
import { showUnlock } from './ui/lock.js';
import './ui/backup.js';
import { buildKeyBlocks } from './ui/settings.js';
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
// ---- The conversation on screen and the list of chats: what the features and the sandbox add to them ----
import { setCommandAsk, startStepClock } from './ui/steps.js';
import { setBranchFields } from './chat/versions.js';
import { setBlockDrawers, setBlockKinds } from './ui/markdown.js';
import { setMessageActions, setQuestionClasses, setReplyParts } from './ui/message.js';
import { branchBefore, branchFrom, copyMessage, copyReply, cutOffNote, downloadFiles, downloadReply, editQuestion, errorNote, refusalNote, retryReply,
  sourcesPart, stoppedNote, usageNote, versionSwitch } from './ui/message-parts.js';
import { askCloud } from './features/save-tokens.js';
import { planStepClass, unlessPlanStep } from './features/plan.js';
import { imageBlock, visualBlock } from './features/visuals.js';
import { speakButton } from './features/voice.js';
import { promptButton } from './features/prompts.js';
import { canvasBlock, canvasButton } from './features/canvas.js';
import { comparePart } from './features/compare.js';
import { pythonBlock } from './features/python.js';
import { sandboxAskEl, sandboxFilesPart } from './sandbox/tool.js';
import { setChatMenu, setListTop } from './ui/sidebar.js';
import { archiveEntry, deleteEntry, downloadEntries, labelsEntry, pinEntry, renameEntry } from './ui/chat-menu.js';
import { projectsPart } from './features/projects.js';
import { shareEntries } from './features/shares.js';
setCommandAsk(sandboxAskEl);                    // the question "run this command?" under a command that waits for an OK
setBlockDrawers([imageBlock]);                  // the blocks of a reply that are shown as something else than a block
setBlockKinds([canvasBlock, pythonBlock, visualBlock]);       // what is added to the other blocks, in the order they get their turn
setQuestionClasses([planStepClass]);            // what marks a question as one of a kind
setMessageActions({                             // the row under a message, left to right
  user: [copyMessage, unlessPlanStep(editQuestion), promptButton, branchBefore, versionSwitch],
  assistant: [versionSwitch, copyReply, speakButton, canvasButton, downloadFiles, downloadReply, branchFrom, retryReply, askCloud, usageNote],
});
setReplyParts([sourcesPart, errorNote, stoppedNote, cutOffNote, sandboxFilesPart, comparePart, refusalNote]);       // under the text of a reply, top to bottom
// A branch of a chat keeps its project, privacy, labels and the values the privacy mask hid; the copied messages lose
// the answers of Compare models.
setBranchFields({ keep: ['projectId', 'private', 'labels', 'maskMap'], drop: ['compare'] });
setListTop([projectsPart]);                     // what stands above the chats in the list, top to bottom
setChatMenu([pinEntry, renameEntry, labelsEntry, archiveEntry, shareEntries, downloadEntries, deleteEntry]);       // the menu of a chat, top to bottom
startStepClock();                               // the time a reply in the making has taken, above its steps
// ---- (end of the conversation on screen) ----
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
