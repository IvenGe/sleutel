// For the automated tests only: with sleutel.test set in this browser, the page hands a few of its parts to the
// test through window.__sl.
import { app } from './core/app.js';
import { S } from './core/settings.js';
import { current } from './core/chats.js';
import { saveChats, saveProjects, saveSettings } from './core/save.js';
import { SYNC } from './core/sync.js';
import { refreshModels } from './chat/models.js';
import { searchChats } from './ui/search.js';
import { newChat, openChat, renderAll } from './ui/navigation.js';
import { kbAdd } from './features/kb.js';
import { addSpend, openCosts } from './features/costs.js';
import { openTasks } from './features/tasks.js';
import { openShares, shares } from './features/shares.js';
import { chatComputers, envOfChat, envSpec, exportEnv, importEnv, sbxEnvs, seedEnvs, switchComputer } from './sandbox/envs.js';
import { sbxLoad } from './sandbox/api.js';
import { riskOf } from './sandbox/risk.js';
import { sandboxHint, sandboxOffer } from './sandbox/tool.js';
import { pickEnv, toggleSandbox } from './sandbox/menu.js';
import { editEnv, envFromRepo, envImport, repoEnv } from './sandbox/editor.js';
import { openTerminal } from './sandbox/terminal.js';
import { openAppearance } from './ui/appearance.js';
import { openSettingsAt, openSettingsTab, pageWith, refreshPart, showTab } from './ui/settings-pages.js';
import { openKeyFor } from './ui/settings.js';
import { renderModes } from './ui/modes.js';
import { claude } from './core/claude-route.js';
import { FIT } from './sandbox/fit.js';
import { releaseFiles } from './core/stored.js';
import { lookUnderWay } from './ui/version.js';
import { forgetList, pairedList } from './paired/api.js';
import { ensureDevices, releaseNow } from './paired/registry.js';
import { PATIENCE } from './chat/stream.js';

// test hook (only when this browser has sleutel.test set)
try { if (localStorage.getItem('sleutel.test') === '1') window.__sl = { S, sync: SYNC, get projects() { return app.projects; }, saveProjects, saveSettings, renderModes, kbAdd, newChat, openChat, refreshModels, setFilter: id => { app.filterProject = id; } }; } catch {}
try { if (window.__sl) Object.assign(window.__sl, { openTasks, openCosts, openShares, addSpend }); } catch {}
try { if (window.__sl) Object.assign(window.__sl, { openAppearance, searchChats, saveChats, renderAll }); } catch {}
// Object.assign would copy what a getter gives at this moment: the chats and shares are read anew each time instead, as
// unlocking and a sync put new lists in their place.
try { if (window.__sl) Object.defineProperties(window.__sl, { chats: { get: () => app.chats }, shares: { get: () => shares } }); } catch {}
try { if (window.__sl) Object.defineProperty(Object.assign(window.__sl, { openSettingsTab, showTab, openSettingsAt, openKeyFor, pageWith, refreshPart }), 'app', { get: () => app }); } catch {}
try { if (window.__sl) Object.assign(window.__sl, { toggleSandbox, pickEnv, editEnv, seedEnvs, sbxLoad, sandboxHint, riskOf, envOfChat, sbxEnvs, openTerminal, envFromRepo, envImport, importEnv, exportEnv, repoEnv, envSpec, current }); } catch {}
try { if (window.__sl) Object.assign(window.__sl, { claude, FIT }); } catch {}
try { if (window.__sl) Object.assign(window.__sl, { releaseFiles, lookUnderWay }); } catch {}
try { if (window.__sl) Object.assign(window.__sl, { computersOf: chatComputers, switchComputer, sandboxOffer }); } catch {}
try { if (window.__sl) Object.assign(window.__sl, { pairedList, forgetList, ensureDevices, releaseNow }); } catch {}
// How long a reply waits for a busy service and for a silent stream: a test makes the waits short.
try { if (window.__sl) Object.assign(window.__sl, { PATIENCE }); } catch {}
