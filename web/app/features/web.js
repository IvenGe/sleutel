// Searching the web and research. Both need a model that can use tools, and so do connectors: what is said about a
// model that cannot is here too.
import { I } from '../core/icons.js';
import { $ } from '../core/dom.js';
import { toolsOk } from '../core/providers.js';
import { S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { renderModes } from '../ui/modes.js';
import { openPlusMenu } from '../ui/plusmenu.js';
import { settingRow, switchEl } from '../ui/controls.js';
import { saveSetting } from '../ui/settings-save.js';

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

/* ---- Settings › Tools › Web: the same three switches as in the + menu, and the same settings ---- */
// Web search and Research are saved as a pair, as switching Web search off stops research too: Undo puts both back.
const both = () => ({ webSearch: !!S.webSearch, research: !!S.research });
const put = v => { S.webSearch = !!v.webSearch; S.research = !!v.research; renderModes(); paintWeb(); };
const WEB = { label: 'Web search', el: { id: 'toolWeb' }, get: both,
  set: v => put(typeof v === 'object' ? v : v ? { webSearch: true, research: !!S.research } : { webSearch: false, research: false }) };
const RESEARCH = { label: 'Research', el: { id: 'toolResearch' }, get: both, set: v => put(typeof v === 'object' ? v : { webSearch: !!S.webSearch, research: !!v }) };
const LINKS = { label: 'Read links', el: { id: 'toolLinks' }, get: () => S.readLinks !== false, set: v => { S.readLinks = !!v; } };
// Research shows Web search as on, as the + menu does.
function paintWeb() {
  const w = $('toolWeb'), r = $('toolResearch');
  if (w) w.checked = !!S.webSearch || !!S.research; if (r) r.checked = !!S.research;
}
function fillWeb(box) {
  box.textContent = '';
  const row = (name, desc, id, checked, setting) => box.appendChild(settingRow({ name, desc, control: switchEl({ id, checked, onChange: v => saveSetting(setting, v) }) }).row);
  row('Web search', 'Sleutel searches the web when a question needs it. Works with Anthropic and OpenAI models.', 'toolWeb', !!S.webSearch || !!S.research, WEB);
  row('Research', 'Many searches, then a report with sources. Turns Web search on too.', 'toolResearch', !!S.research, RESEARCH);
  row('Read links', 'Pages you paste a link to are read for the model.', 'toolLinks', S.readLinks !== false, LINKS);
}
// Its part of Settings (Tools › Web: Web search, Research, Read links).
export const webToolsSettings = { box: 'setWeb', holds: ['toolWeb', 'toolResearch', 'toolLinks'], fill: fillWeb };
