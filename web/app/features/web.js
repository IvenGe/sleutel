// Searching the web and research. Both need a model that can use tools, and so do connectors: what is said about a
// model that cannot is here too.
import { toolsOk } from '../core/providers.js';
import { S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { renderModes } from '../ui/modes.js';

// Why a pill is greyed out with the chosen model. Nothing when that model can use tools.
export const toolsWhy = () => toolsOk(S.provider) ? '' : 'Not available for this model. Works with Claude and OpenAI models.';

// One pill for the two: research searches the web by itself, so with Research on there is no pill for Web search.
export const webPill = () => {
  const why = toolsWhy();
  if (S.research) return { text: 'Research', off: !!why, title: why, remove() { S.research = false; saveSettings(); renderModes(); } };
  if (S.webSearch) return { text: 'Web search', off: !!why, title: why, remove() { S.webSearch = false; saveSettings(); renderModes(); } };
};
