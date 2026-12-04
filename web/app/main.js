// Starts Sleutel: loads every part, then paints the page and starts the sync.
import { on } from './core/events.js';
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
// What the layers below say happened (core/events.js), and the parts of the screen that hear it, in the order they
// are told. The listeners are in place before the app starts: nothing is said while the modules load.
on('notice', toast);
// ---- One reply: the parts of its system text, and the steps of the send loop, in their order ----
import { baseText, fileHint, leanNote, ownInstructions, projectInstructions, researchHint, setSystemParts, skillInstructions } from './chat/system.js';
import { memoryFacts, memoryHint, rememberReply } from './features/memory.js';
import { codeHint } from './features/python.js';
import { visualHint } from './features/visuals.js';
import { configureSend } from './chat/send.js';
import { routeTurn, shortenTurn } from './chat/router.js';
import { serviceTools } from './chat/talk.js';
import { offerTools } from './chat/tools.js';
import { nameChat } from './chat/title.js';
import { planFirst, planNoteText, planTurn } from './features/plan.js';
import { readTurnLinks } from './features/links.js';
import { maskPrivacy, maskTurn, sealSystem, unmaskReply } from './features/mask.js';
import { councilNote, holdCouncil } from './features/council.js';
import { canvasText } from './features/canvas.js';
import { knowledgeText } from './features/kb.js';
import { compareTap } from './features/compare.js';
import { countSpend } from './features/costs.js';
import { readAloud } from './features/voice.js';
import { commandTool } from './sandbox/tool.js';
import { liveView, paintName } from './ui/live.js';
setSystemParts([ownInstructions, memoryFacts, projectInstructions, skillInstructions, researchHint, codeHint, fileHint, visualHint, leanNote]);
configureSend({
  takeover: [planFirst],                                    // a message the work plan answers its own way
  prepare: [planTurn, readTurnLinks, routeTurn, shortenTurn, serviceTools, maskTurn, holdCouncil],
  system: [baseText, councilNote, planNoteText, canvasText, knowledgeText, memoryHint, compareTap, sealSystem, offerTools],
  tools: [commandTool],
  finish: [unmaskReply, rememberReply, countSpend],
  after: [readAloud, nameChat],
  privacy: maskPrivacy,
  view: liveView,
});
on('chat-named', paintName);
// ---- (end of one reply) ----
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
