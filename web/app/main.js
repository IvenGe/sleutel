// Starts Sleutel: loads every part, then paints the page and starts the sync.
import { on } from './core/events.js';
import { I } from './core/icons.js';
import { isSmall } from './core/dom.js';
import './core/storage.js';
import './core/providers.js';
import { app } from './core/app.js';
import { placeServices, S } from './core/settings.js';
import './features/setting-places.js';         // before any feature is loaded: their settings get the place they always had
import './core/vault.js';
import './core/chats.js';
import './core/save.js';
import { SYNC } from './core/sync.js';
import { chatsGone, filesAfterSync, setMoveHold, setThumbMaker } from './core/stored.js';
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
import { newCommand, renderAll, renderNews, setPainters } from './ui/navigation.js';
import { filesEntry, pictureThumb } from './ui/attachments.js';
import { enterRow, renderChips, syncSend } from './ui/composer.js';
import { editing } from './ui/versions.js';
import { dropPrivate, paintPrivate, privateCommand, wirePrivateButton } from './features/private.js';
import { projectEntry, projectPill } from './features/projects.js';
import { skillPills, skillsEntry, skillsSettings } from './features/skills.js';
import { connectorPills, connectorsEntry, connectorsSettings } from './features/connectors.js';
import { saveTokensEntry, saveTokensPill, saveTokensSettings } from './features/save-tokens.js';
import { screenshotEntry } from './features/screenshot.js';
import { maskEntry, maskPanelEntry, maskPill, maskSettings } from './features/mask.js';
import { agentsCommand, councilEntry, councilPill, councilSettings } from './features/council.js';
import { paintPlan, planCommand, planEntry, planPill, planSettings, settleStep, wirePlanButton } from './features/plan.js';
import { createEntry, diagramCommand, imageCommand, picturesSettings, slidesCommand } from './features/visuals.js';
import { voiceSettings, wireMic } from './features/voice.js';
import { commandsSettings, promptsCommand, promptsEntry, promptsSettings, setSlashCommands, slashOpen, wireSlash } from './features/prompts.js';
import { canvasCommand, paintCanvas } from './features/canvas.js';
import { memoryCommand, memorySettings } from './features/memory.js';
import { filesCommand, kbFiles, kbKeep, projectFilesEntry } from './features/kb.js';
import { readLinksEntry } from './features/links.js';
import { researchEntry, toolsNote, webPill, webSearchEntry, webToolsSettings } from './features/web.js';
import { compareCommand, compareEntry, comparePill, compareSettings } from './features/compare.js';
import './features/python.js';
import { costEntry, costsCommand, costsSettings } from './features/costs.js';
import { isOwner, ownerSettings } from './features/owner.js';
import { tasksCommand, tasksSettings } from './features/tasks.js';
import { shareCommand, sharesSettings } from './features/shares.js';
import './sandbox/envs.js';
import { sbxLoad } from './sandbox/api.js';
import './sandbox/risk.js';
import './sandbox/tool.js';
import { computerCommand, computerEntry, computerPill } from './sandbox/menu.js';
import './sandbox/editor.js';
import { terminalCommand } from './sandbox/terminal.js';
import { computerToolSettings, environmentsCommand, sandboxSettings } from './sandbox/settings.js';
import { agentsSettings } from './sandbox/agents.js';
import { secretsSettings } from './sandbox/secrets.js';
import { foundSettings, serviceListSettings, servicesSettings } from './features/services.js';
import { glanceSettings } from './features/glance.js';
import { notifyReplyDone, notifySettings, notifyTaskResults, wireNotify } from './features/notify.js';
import { awakeRow, watchAwake } from './features/awake.js';
import { archivedSettings } from './features/archived.js';
import { asidesSettings } from './ui/asides.js';
import { trashSettings } from './features/trash.js';
import { paintMoving, storageSettings } from './features/storage-page.js';
import { passwordsSettings, vaultSettings } from './features/vault.js';
import { vaultMoveSettings } from './features/vault-import.js';
import { accessibilitySettings, appearanceSettings } from './ui/appearance.js';
import { installSettings } from './ui/install.js';
import { versionSettings, watchVersion } from './ui/version.js';
import { repaintOpenPage, setSettingsPages } from './ui/settings-pages.js';
import './ui/editor.js';
import { setPlusMenu } from './ui/plusmenu.js';
import { renderModes, setPills } from './ui/modes.js';
import { idleSettings, setLockFiles, showUnlock, wireIdleLock } from './ui/lock.js';
import './ui/backup.js';
import { backupSettings } from './features/backup.js';
import { buildKeyBlocks, paintClaudeKey, settingsEntry, wireKeyFields } from './ui/settings.js';
import { wireModelButton } from './ui/modelmenu.js';
import { shortcutsCommand, shortcutsSettings, wireShortcuts } from './ui/shortcuts.js';
import { wireQuote } from './ui/quote.js';
import { input, wirePage } from './ui/events.js';
import './testhook.js';

// What the layers below say happened (core/events.js), and the parts of the screen that hear it, in the order they
// are told. The listeners are in place before the app starts: nothing is said while the modules load.
on('notice', toast);
on('sync-state-changed', paintUser);
on('sync-state-changed', paintSyncState);
on('sync-state-changed', filesAfterSync);     // the server's files of chats deleted here go once it has the delete; files still in chats move there
on('settings-replaced', placeServices);         // first: the services another device added are known before a model is picked
on('settings-replaced', applyTheme);
on('settings-replaced', ensureModel);
on('settings-replaced', repaintOpenPage);   // last: the page of Settings that is open shows what came, except what is being typed
on('data-changed', renderNews);                // news of other chats leaves the open conversation as it is
on('data-changed', notifyTaskResults);
on('chats-deleted', chatsGone);                // here or on another device: the uploads of those chats stop, their bytes leave this page
on('reply-done', notifyReplyDone);
on('reply-done', settleStep);              // the reply to a step of a work plan, also after Retry, settles that step
on('passphrase-needed', showUnlock);
on('files-moving', paintMoving);             // Settings › Storage, while it is open, says how far the move of the attachments is
on('model-checked', paintModel);
on('model-checked', renderModes);
// Once it is known whether this site offers Claude (core/claude-route.js): what the page says about it, and a choice of model that works.
on('claude-route-known', paintUser);
on('claude-route-known', paintClaudeKey);
on('claude-route-known', ensureModel);
setLockFiles(kbFiles, kbKeep);                  // the text of the project files follows the lock when it changes here
setThumbMaker(pictureThumb);                    // a picture kept on the server carries a small one of itself in its chat
setMoveHold(editing);                           // a chat whose question is being edited keeps its files as they are until it is done
// The + menu: its lines, group by group under their headings (none above the first, a blank one above the last), and
// the note under it.
setPlusMenu([
  { heading: '', entries: [filesEntry, screenshotEntry, createEntry, promptsEntry] },
  { heading: 'Project', entries: [projectEntry, projectFilesEntry] },
  { heading: 'Web', entries: [webSearchEntry, researchEntry, readLinksEntry] },
  { heading: 'Tools', entries: [skillsEntry, connectorsEntry, computerEntry] },
  { heading: 'Modes', entries: [planEntry, councilEntry, compareEntry, saveTokensEntry, maskEntry] },
  { heading: ' ', entries: [settingsEntry] },
], toolsNote);
// The pills above the message box, in the order they stand in, each with the line of the + menu whose menu it opens
// (null: none).
setPills([[projectPill, projectEntry], [webPill, null], [skillPills, skillsEntry], [connectorPills, connectorsEntry], [computerPill, computerEntry], [planPill, planEntry],
  [councilPill, councilEntry], [comparePill, compareEntry], [saveTokensPill, saveTokensEntry], [maskPill, maskEntry]]);
// The / commands, in the order of the list that opens in the message box.
setSlashCommands([newCommand, promptsCommand, branchCommand, shortcutsCommand, privateCommand, planCommand, agentsCommand, canvasCommand, diagramCommand, imageCommand, slidesCommand, costsCommand,
  memoryCommand, compareCommand, filesCommand, tasksCommand, shareCommand, computerCommand, environmentsCommand, terminalCommand]);
// The pages of Settings, in the rail under the headings of their groups, and what stands on each, section by section
// (ui/settings-pages.js says how a page is given). Every change is saved as it is made.
const APP = 'App', AI = 'AI', AUTO = 'Automation', DATA = 'Data & privacy';
// General › On this device: what is kept in this browser only, never synced: what Enter does in the message box, and
// whether the screen stays on while Sleutel works.
const deviceSettings = { box: 'setDevice', holds: ['enterKey', 'keepAwake'], fill: box => { box.textContent = ''; box.append(enterRow(), awakeRow()); } };
setSettingsPages([
  { id: 'general', group: APP, label: 'General', icon: I.gear, desc: 'At a glance, replies, install',
    intro: 'What is set up at a glance, how replies are made, and this app.',
    sections: [{ heading: 'At a glance', parts: [glanceSettings] }, { heading: 'Replies', parts: ['fMax', 'fFiles'] },
      { heading: 'On this device', desc: 'Kept in this browser only.', parts: [deviceSettings] }, { heading: 'This app', parts: [installSettings, versionSettings] }] },
  { id: 'personal', group: APP, label: 'Personalization', icon: I.brain, desc: 'Your name, instructions, memory',
    intro: 'What Sleutel knows about you: your name, your instructions and what it remembers.',
    sections: [{ heading: 'About you', parts: [{ field: 'fName', maxWidth: '420px' }, 'fSystem'] }, { heading: 'Memory', parts: [memorySettings] }] },
  { id: 'look', group: APP, label: 'Appearance', icon: I.palette, desc: 'Theme, colour, text size, motion',
    intro: 'Theme, colour, text size and motion. Saved with your settings, so your other devices look the same.',
    sections: [{ heading: 'Look', parts: [appearanceSettings] }, { heading: 'Accessibility', parts: [accessibilitySettings] }] },
  { id: 'voice', group: APP, label: 'Voice', icon: I.speaker, desc: 'Reading aloud, speech to text',
    intro: 'Reading replies aloud, and speaking instead of typing.',
    sections: [{ heading: null, titles: [['Reading aloud', 'ss-voiceRead'], ['Speech to text', 'ss-voiceSpeech']], parts: [voiceSettings] }] },
  { id: 'notify', group: APP, label: 'Notifications', icon: I.bell, desc: 'Replies, approvals, task results',
    intro: 'Messages from Sleutel while it is open in another tab or window. Set per device.',
    sections: [{ heading: null, titles: [['This browser', 'ss-notifyBrowser'], ['Notify me when', 'ss-notifyWhen'], ['What they show', 'ss-notifyWhat']], parts: [notifySettings] }] },
  { id: 'prompts', group: APP, label: 'Prompts & commands', icon: I.slashIco, desc: 'Your prompts, commands, shortcuts', index: true,
    intro: 'Your own / prompts, the built-in commands, and the keyboard shortcuts.',
    sections: [{ heading: 'Your prompts', parts: [promptsSettings] }, { heading: 'Commands', parts: [commandsSettings] }, { heading: 'Keyboard shortcuts', parts: [shortcutsSettings] }] },
  { id: 'models', group: AI, label: 'Models & keys', icon: I.key(16, 1.8), desc: 'AI services, keys, local model', index: true,
    intro: 'The AI services you use and the model on your own computer. A service is saved as soon as it is added.',
    sections: [{ heading: 'Your AI services', parts: [serviceListSettings] }, { heading: 'Add a service', parts: ['keyBlocks', servicesSettings] },
      { heading: 'On this computer', desc: 'Sleutel has one local model; add other servers by their address.', parts: ['fLocal', foundSettings] }] },
  { id: 'tools', group: AI, label: 'Tools', icon: I.plug, desc: 'Web, skills, connectors, pictures',
    intro: 'What Sleutel can use in a chat. These are the same switches as in the + menu. What you turn on stays on for every chat.',
    sections: [{ heading: 'Web', parts: [webToolsSettings] }, { heading: 'Skills', parts: [skillsSettings] }, { heading: 'Connectors', parts: [connectorsSettings] },
      { heading: 'Pictures', parts: [picturesSettings] }, { heading: 'Computer', parts: [computerToolSettings] }] },
  { id: 'modes', group: AI, label: 'Modes', icon: I.agents, desc: 'Work plan, multi-agent, compare, save tokens, mask', index: true,
    intro: 'Ways of answering. These are the same switches as in the + menu. What you turn on stays on for every chat.',
    sections: [{ heading: 'Work plan', parts: [planSettings] }, { heading: 'Multi-agent', titles: [['Agents', 'ss-councilAgents'], ['AI services', 'ss-councilServices']], parts: [councilSettings] }, { heading: 'Compare models', parts: [compareSettings] },
      { heading: 'Save tokens', parts: [saveTokensSettings] }, { heading: 'Privacy mask', parts: [maskSettings] }] },
  { id: 'usage', group: AI, label: 'Usage & costs', icon: I.coin, desc: 'What your use costs',
    intro: 'What your use of the AI services costs, by estimate.',
    sections: [{ heading: null, parts: [costsSettings] }] },
  { id: 'computer', group: AUTO, label: 'Computer', icon: I.terminal, desc: 'Sandbox, environments, agent programs', index: true,
    intro: 'The Linux sandbox where Sleutel runs commands: its environments, when it asks you, and what runs on the server.',
    sections: [{ heading: null, titles: [['Computer', 'ss-sbxComputer'], ['Environments', 'ss-sbxEnvs', () => SYNC.on()], ['Running now', 'ss-sbxRunning', () => SYNC.on()]], parts: [sandboxSettings] },
      { heading: 'Agent programs', parts: [agentsSettings] }] },
  { id: 'tasks', group: AUTO, label: 'Scheduled tasks', icon: I.clock, desc: 'Prompts that run at a set time',
    intro: 'What Sleutel does on the server at a set time, also when your devices are off.',
    sections: [{ heading: 'Tasks', parts: [tasksSettings] }] },
  { id: 'security', group: DATA, label: 'Security', icon: I.shield, desc: 'Encryption and locking',
    intro: 'Encryption with your passphrase, and locking Sleutel.',
    sections: [{ heading: 'Encryption', parts: ['lockRow'] }, { heading: 'Locking', parts: [idleSettings], when: () => !!S.lock }] },
  { id: 'vault', group: DATA, label: 'Passwords & keys', icon: I.lock, desc: 'Keys, sandbox secrets, saved passwords', index: true,
    intro: 'Every key and password Sleutel keeps, in one place. Never sent to an AI service.',
    sections: [{ heading: null, titles: [['Keys Sleutel uses', 'ss-vaultKeys']], parts: [vaultSettings] }, { heading: 'Sandbox secrets', parts: [secretsSettings] },
      { heading: null, titles: [['Saved passwords', 'ss-vaultItems'], ['Safety', 'ss-vaultSafety']], parts: [passwordsSettings] },
      { heading: 'Move to and from other password managers', parts: [vaultMoveSettings] }] },
  { id: 'data', group: DATA, label: 'Data controls', icon: I.archive, desc: 'Shared links, archive, export, delete',
    intro: 'Shared links, archived chats, what a sync kept aside, backups, deleting your chats and restoring them.',
    sections: [{ heading: 'Shared links', parts: [sharesSettings] }, { heading: 'Archived chats', parts: [archivedSettings] },
      { heading: 'Kept aside', desc: 'Settings and projects that another device’s copy replaced when the two were merged. Use puts a value back on every device; Dismiss drops it. A chat shows its own next to its title.', parts: [asidesSettings] },
      { heading: 'Backup', parts: [backupSettings] }, { heading: 'Your chats', parts: ['exportBtn'] }, { heading: 'Deleted chats', parts: [trashSettings] }] },
  { id: 'storage', group: DATA, label: 'Storage', icon: I.storage, desc: 'Space used in this browser and on the server',
    intro: 'How much this browser and the Sleutel server keep for Sleutel, and what takes the space.',
    sections: [{ heading: null, titles: [['This browser', 'ss-storBrowser'], ['What takes the space', 'ss-storParts'], ['Largest chats', 'ss-storLargest', () => app.chats.some(c => !c.private)],
      ['On the server', 'ss-storServer', () => !!SYNC.account()]], parts: [storageSettings] }] },
  { id: 'account', group: DATA, label: 'Account', icon: I.globe, desc: 'E-mail, sync, sign out', when: () => SYNC.on(),
    intro: 'Your account and sync between devices.',
    sections: [{ heading: 'Account', parts: ['acctField'] },
      // For the owner of the site only (OWNER_EMAIL): the people and a check of the server, a box of its own.
      { heading: null, titles: [['People', 'ss-ownerPeople', isOwner], ['Server check', 'ss-ownerHealth', isOwner]], parts: [ownerSettings], when: isOwner }] },
]);
// What is painted again when another chat is opened or the open one changes, in this order.
setPainters([dropPrivate, renderList, renderThread, renderChips, renderModes, syncSend, paintPrivate, paintPlan, paintCanvas]);
// The buttons, boxes and keys. A feature wires its own controls, and the Settings dialog its key fields. The / list is
// wired before the page, so that its listeners on the message box keep their old place, before the one that sets the
// height. Its key listener captures, so Enter on a line of the list picks that line and never sends the message.
wirePlanButton(); wireMic(); wireSlash(); wirePrivateButton();
wirePage(); wireKeyFields(); wireModelButton(); wireShortcuts(slashOpen);
wireNotify(); wireIdleLock();
wireQuote();                                    // Quote by a selection in a reply, and Ctrl+Shift+Q (ui/quote.js)
watchAwake();                                   // the screen stays on while the thread is busy (features/awake.js)
// ---- The conversation on screen and the list of chats: what the features and the sandbox add to them ----
import { setCommandAsk, setCommandMore, startStepClock } from './ui/steps.js';
import { setBranchFields } from './chat/versions.js';
import { setBlockDrawers, setBlockKinds } from './ui/markdown.js';
import { setMessageActions, setQuestionClasses, setQuestionFiles, setReplyAfter, setReplyParts } from './ui/message.js';
import { branchBefore, branchFrom, continueClass, continuePart, copyMessage, copyReply, cutOffNote, downloadFiles, downloadReply, editedNote, editQuestion, editReplyButton, errorNote, questionFiles, refusalNote, retryReply,
  sourcesPart, stoppedNote, usageNote, versionSwitch } from './ui/message-parts.js';
import { deleteMessage } from './ui/message-delete.js';
import { askCloud } from './features/save-tokens.js';
import { planStepClass, unlessPlanStep } from './features/plan.js';
import { imageBlock, visualBlock } from './features/visuals.js';
import { speakButton } from './features/voice.js';
import { promptButton } from './features/prompts.js';
import { canvasBlock, canvasButton } from './features/canvas.js';
import { comparePart } from './features/compare.js';
import { pythonBlock } from './features/python.js';
import { sandboxAskEl, sandboxFilesPart, sandboxStepMore } from './sandbox/tool.js';
import { setChatMenu, setListTop } from './ui/sidebar.js';
import { setWelcome } from './ui/welcome.js';
import { archiveEntry, deleteEntry, downloadEntries, labelsEntry, pinEntry, renameEntry } from './ui/chat-menu.js';
import { findEntry } from './ui/findbar.js';
import { questionsEntry } from './ui/questions.js';
import { moveEntry, projectsPart } from './features/projects.js';
import { linksNote, shareEntries, shareReplyButton } from './features/shares.js';
setCommandAsk(sandboxAskEl);                    // the question "run this command?" under a command that waits for an OK
setCommandMore(sandboxStepMore);                // under a command whose hosts the network list refused: Allow <host>
setBlockDrawers([imageBlock]);                  // the blocks of a reply that are shown as something else than a block
setBlockKinds([canvasBlock, pythonBlock, visualBlock]);       // what is added to the other blocks, in the order they get their turn
setQuestionClasses([planStepClass, continueClass]);            // what marks a question as one of a kind: a step of a plan, the question of Continue
setQuestionFiles(questionFiles);                // the files sent with a question: a picture opens whole, another file downloads
// Edit reply is not offered under the reply to a step of a work plan (features/plan.js marks the question of a step):
// the plan reads that reply to settle the step.
const unlessStepReply = entry => ctx => !(ctx.i > 0 && planStepClass(ctx.chat.messages[ctx.i - 1] || {})) && entry(ctx);
setMessageActions({                             // the row under a message, left to right
  user: [copyMessage, unlessPlanStep(editQuestion), promptButton, branchBefore, deleteMessage, versionSwitch],
  assistant: [versionSwitch, copyReply, unlessStepReply(editReplyButton), speakButton, canvasButton, downloadFiles, downloadReply, shareReplyButton, branchFrom, retryReply, askCloud, deleteMessage, editedNote, usageNote],
});
setReplyParts([sourcesPart, errorNote, stoppedNote, cutOffNote, continuePart, sandboxFilesPart, refusalNote]);       // under the text of a reply, top to bottom
setReplyAfter([comparePart]);                   // after the row of buttons under a reply: the answers of other models, with buttons of their own
// A branch of a chat keeps its project, privacy, labels, the values the privacy mask hid and those it sends as they are,
// the names the local model found (with what it read of what goes along with the messages), and its computers with the
// main one in envId, which older pages read, and when each was switched (their sandboxes are new: the branch is a chat
// of its own); the copied
// messages lose the answers of Compare models and what the name of the first chat took, and are marked as copies: they
// were paid for in the chat they came from (core/prices.js chatCost leaves them out of what the branch cost).
setBranchFields({ keep: ['projectId', 'private', 'labels', 'maskMap', 'maskWords', 'maskKeep', 'namesSeen', 'computers', 'envId', 'computersAt'], drop: ['compare', 'titleUsage'], mark: ['copied'] });
setListTop([projectsPart]);                     // what stands above the chats in the list, top to bottom
setWelcome({ starters: [filesEntry, projectEntry, computerEntry], sandbox: sbxLoad });     // the welcome of an account without chats: what it starts with
setChatMenu([pinEntry, renameEntry, labelsEntry, moveEntry, archiveEntry, findEntry, questionsEntry, shareEntries, downloadEntries, maskPanelEntry, costEntry, c => deleteEntry(c, linksNote(c.id))]);       // the menu of a chat, top to bottom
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
watchVersion();                                 // a notice when the server has a newer page than this one
