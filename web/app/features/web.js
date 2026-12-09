// Searching the web and research. Both need a model that can use tools, and so do connectors: what is said about a
// model that cannot is here too.
import { I } from '../core/icons.js';
import { toolsOk } from '../core/providers.js';
import { S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { renderModes } from '../ui/modes.js';
import { openPlusMenu } from '../ui/plusmenu.js';

// Why a pill is greyed out with the chosen model. Nothing when that model can use tools.
export const toolsWhy = () => toolsOk(S.provider) ? '' : 'Not available for this model. Works with Anthropic and OpenAI models.';
// The note under the + menu with such a model.
export const toolsNote = () => toolsOk(S.provider) ? '' : 'Web search, research and connectors work with Anthropic and OpenAI models. Skills and projects work with every model.';

// The two switches in the + menu. Research searches the web by itself: Web search shows as on with it, and switching
// Web search off stops research too. A switch draws the menu again, which stays open with the focus on that line.
export const researchEntry = () => ({ label: 'Research', sub: 'Many searches, then a report with sources', icon: I.research, on: !!S.research,
  run: () => { S.research = !S.research; saveSettings(); renderModes(); openPlusMenu(); } });
export const webSearchEntry = () => ({ label: 'Web search', icon: I.globe, on: !!S.webSearch || !!S.research,
  run: () => { const on = S.webSearch || S.research; S.webSearch = !on; if (on) S.research = false; saveSettings(); renderModes(); openPlusMenu(); } });
// One pill for the two: research searches the web by itself, so with Research on there is no pill for Web search.
export const webPill = () => {
  const why = toolsWhy();
  if (S.research) return { text: 'Research', icon: I.research, off: !!why, title: why, remove() { S.research = false; saveSettings(); renderModes(); } };
  if (S.webSearch) return { text: 'Web search', icon: I.globe, off: !!why, title: why, remove() { S.webSearch = false; saveSettings(); renderModes(); } };
};
// Its part of Settings (Tools › Web: Web search, Research, Read links). What it shows comes later; until then its
// section is left out.
export const webToolsSettings = { box: 'setWeb' };
