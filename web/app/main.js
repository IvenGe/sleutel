// Starts Sleutel: loads every part, then paints the page and starts the sync.
import { on } from './core/events.js';
import { I } from './core/icons.js';
import { isSmall } from './core/dom.js';
import './core/storage.js';
import './core/providers.js';
import './core/app.js';
import { placeServices, S } from './core/settings.js';
import './features/setting-places.js';         // before any feature is loaded: their settings get the place they always had
import './core/vault.js';
import './core/chats.js';
import './core/save.js';
import { SYNC } from './core/sync.js';
import { toast } from './ui/toast.js';
import './ui/menu.js';
import './ui/panel.js';
import { applyTheme, paintChrome, paintUser, setSide } from './ui/theme.js';
import { paintSyncState } from './ui/syncstate.js';
import './ui/steps.js';
import { ensureModel, refreshModels } from './chat/models.js';
import { paintModel } from './ui/modelname.js';
import './chat/api.js';
import './chat/router.js';
import './chat/formats/index.js';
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
import { dropPrivate, paintPrivate, privateCommand, wirePrivateButton } from './features/private.js';
import { projectEntry, projectPill } from './features/projects.js';
import { skillPills, skillsEntry } from './features/skills.js';
import { connectorPills, connectorsEntry } from './features/connectors.js';
import { saveTokensEntry, saveTokensPill } from './features/save-tokens.js';
import { screenshotEntry } from './features/screenshot.js';
import { maskEntry, maskPill } from './features/mask.js';
import { agentsCommand, councilEntry, councilPill } from './features/council.js';
import { paintPlan, planCommand, planEntry, planPill, wirePlanButton } from './features/plan.js';
import { createEntry, diagramCommand, imageCommand, slidesCommand } from './features/visuals.js';
import { voiceSettings, wireMic } from './features/voice.js';
import { promptsCommand, promptsEntry, setSlashCommands, slashOpen, wireSlash } from './features/prompts.js';
import { canvasCommand, paintCanvas } from './features/canvas.js';
import { memoryCommand, memorySettings } from './features/memory.js';
import { filesCommand, projectFilesEntry } from './features/kb.js';
import { readLinksEntry } from './features/links.js';
import { researchEntry, toolsNote, webPill, webSearchEntry } from './features/web.js';
import { compareCommand, compareEntry, comparePill } from './features/compare.js';
import './features/python.js';
import { costsCommand, costsSettings } from './features/costs.js';
import { tasksCommand, tasksSettings } from './features/tasks.js';
import { shareCommand, sharesSettings } from './features/shares.js';
import './sandbox/envs.js';
import './sandbox/api.js';
import './sandbox/risk.js';
import './sandbox/tool.js';
import { computerCommand, computerEntry, computerPill } from './sandbox/menu.js';
import './sandbox/editor.js';
import { terminalCommand } from './sandbox/terminal.js';
import { environmentsCommand, sandboxSettings } from './sandbox/settings.js';
import { servicesSettings } from './features/services.js';
import { appearanceSettings } from './ui/appearance.js';
import './ui/install.js';
import { setSettingsPages } from './ui/settings-pages.js';
import './ui/editor.js';
import { setPlusMenu } from './ui/plusmenu.js';
import { renderModes, setPills } from './ui/modes.js';
import { showUnlock } from './ui/lock.js';
import './ui/backup.js';
import { buildKeyBlocks, paintClaudeKey, settingsEntry, wireKeyFields } from './ui/settings.js';
import { wireModelButton } from './ui/modelmenu.js';
import { shortcutsCommand, wireShortcuts } from './ui/shortcuts.js';
import { input, wirePage } from './ui/events.js';
import './testhook.js';

// What the layers below say happened (core/events.js), and the parts of the screen that hear it, in the order they
// are told. The listeners are in place before the app starts: nothing is said while the modules load.
on('notice', toast);
on('sync-state-changed', paintUser);
on('sync-state-changed', paintSyncState);
on('settings-replaced', placeServices);         // first: the services another device added are known before a model is picked
on('settings-replaced', applyTheme);
on('settings-replaced', ensureModel);
on('data-changed', renderAll);
on('passphrase-needed', showUnlock);
on('model-checked', paintModel);
on('model-checked', renderModes);
// Once it is known whether this site offers Claude (core/claude-route.js): what the page says about it, and a choice of model that works.
on('claude-route-known', paintUser);
on('claude-route-known', paintClaudeKey);
on('claude-route-known', ensureModel);
// The + menu: its lines, group by group under their headings (none above the first, a blank one above the last), and
// the note under it.
setPlusMenu([
  { heading: '', entries: [filesEntry, screenshotEntry, createEntry, promptsEntry, projectEntry] },
  { heading: 'Tools', entries: [skillsEntry, connectorsEntry, saveTokensEntry, planEntry, councilEntry, maskEntry, compareEntry, computerEntry, projectFilesEntry] },
  { heading: 'Web', entries: [researchEntry, readLinksEntry, webSearchEntry] },
  { heading: ' ', entries: [settingsEntry] },
], toolsNote);
// The pills above the message box, in the order they stand in.
setPills([projectPill, saveTokensPill, planPill, councilPill, computerPill, comparePill, maskPill, webPill, skillPills, connectorPills]);
// The / commands, in the order of the list that opens in the message box.
setSlashCommands([newCommand, promptsCommand, branchCommand, shortcutsCommand, privateCommand, planCommand, agentsCommand, canvasCommand, diagramCommand, imageCommand, slidesCommand, costsCommand,
  memoryCommand, compareCommand, filesCommand, tasksCommand, shareCommand, computerCommand, environmentsCommand, terminalCommand]);
// The pages of Settings, in the order of their tabs, and what stands on each. What is changed on a live page is saved right away.
setSettingsPages([
  { id: 'general', label: 'General', icon: I.gear, intro: 'Your name, instructions for every chat, replies and voice.', parts: [{ field: 'fName', maxWidth: '420px' }, 'fSystem', { row: 'fMax' }, 'fFiles', voiceSettings] },
  { id: 'models', label: 'Models & keys', icon: I.key(16, 1.8), intro: 'The AI services you use and the model on your own computer.', parts: ['keyBlocks', 'fLocal', servicesSettings] },
  // The old list of themes stays on its page, out of sight: saving the dialog still reads it.
  { id: 'look', label: 'Appearance', icon: I.palette, intro: 'Theme, colour, text size and width.', live: true, parts: [appearanceSettings, { field: 'fTheme', hidden: true }] },
  { id: 'memory', label: 'Memory', icon: I.brain, intro: 'What Sleutel remembers about you across chats.', live: true, parts: [memorySettings] },
  { id: 'usage', label: 'Usage & costs', icon: I.coin, intro: 'What your use of the AI services costs.', live: true, parts: [costsSettings] },
  { id: 'auto', label: 'Automation', icon: I.clock, intro: 'The sandbox computer and its environments, scheduled tasks and shared links.', live: true, parts: [sandboxSettings, tasksSettings, sharesSettings] },
  { id: 'privacy', label: 'Privacy & data', icon: I.shield, intro: 'Encryption, backups and deleting your chats.', live: true, parts: ['lockRow', 'exportBtn'] },
  { id: 'account', label: 'Account', icon: I.globe, intro: 'Your account and sync between devices.', live: true, when: () => SYNC.on(), parts: ['acctField'] },
]);
// What is painted again when another chat is opened or the open one changes, in this order.
setPainters([dropPrivate, renderList, renderThread, renderChips, renderModes, syncSend, paintPrivate, paintPlan, paintCanvas]);
// The buttons, boxes and keys. A feature wires its own controls, and the Settings dialog its key fields. The / list is
// wired before the page, so that its listeners on the message box keep their old place, before the one that sets the
// height. Its key listener captures, so Enter on a line of the list picks that line and never sends the message.
wirePlanButton(); wireMic(); wireSlash(); wirePrivateButton();
wirePage(); wireKeyFields(); wireModelButton(); wireShortcuts(slashOpen);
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
