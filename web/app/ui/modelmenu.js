// The menu of the model button: the model that answers and how hard it thinks. The services that are ready come first,
// each with its models; what can still be added is together at the end, under 'Add a service'.
import { I } from '../core/icons.js';
import { $ } from '../core/dom.js';
import { ALL, EFFORTS, PROVIDERS } from '../core/providers.js';
import { ready, S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { closeMenu, menuEl, openMenu } from './menu.js';
import { ensureModel, hiddenIds, modelList } from '../chat/models.js';
import { openKeyFor, openSettingsAt } from './settings.js';

const NOTE = 'The model you pick answers your next message. You can switch in the middle of a chat.';
const levelOf = () => EFFORTS.find(e => e.id === S.effort) || EFFORTS[1];
const article = name => /^[aeiou]/i.test(name) ? 'an' : 'a';
// A menu opened from a button other than the model button (the one under an error, ui/message-parts.js) stands at the
// model button all the same, where a model is chosen. It gives the focus back to the button it was opened from, which
// says whether its menu is open; when that button was drawn anew meanwhile, the model button takes the focus instead.
const openedFrom = to => to ? { returnTo: to, onOpen: () => to.setAttribute('aria-expanded', 'true'), onClose: () => {
  to.setAttribute('aria-expanded', 'false');
  if (!to.isConnected && document.activeElement === document.body) $('modelBtn').focus({ preventScroll: true });
} } : {};

// Back goes to the model menu, on its Effort line, where this menu was opened from. to: the button the model menu was
// opened from, when that is not the model button.
function openEffortMenu(to) {
  const levels = EFFORTS.map(e => ({ label: e.label, badge: e.badge || e.warn, warnBadge: !!e.warn, checked: e.id === S.effort,
    run: () => { S.effort = e.id; ensureModel(); saveSettings(); $('input').focus(); } }));
  openMenu($('modelBtn'), [{ label: 'Back', icon: I.back, run: () => openModelMenu({ focus: 'first', returnTo: to }) }, ...levels],
    { alignRight: true, pick: true, intro: 'Higher effort means more thorough replies, but takes longer and costs more tokens.',
      note: 'Models that lack a level get the nearest one they support. Models without thinking ignore this.', ...openedFrom(to) });
}

// A line per model: its name, and its id where the pointer rests. The id is a second line only where it tells what the
// name does not: the maker of a model of a service that offers those of many makers (OpenRouter), or which of two
// models of the same name this one is.
function modelLines(p, twice) {
  return modelList(p).map(m => ({ label: m.name, title: m.id, checked: p === S.provider && m.id === S.model,
    sub: m.id !== m.name && ((PROVIDERS[p].catalog && m.id.includes('/')) || twice.has(m.name)) ? m.id : '',
    run: () => { delete S._auto; S.provider = p; S.model = m.id; S.modelPicked = true; ensureModel(); saveSettings(); $('input').focus(); } }));
}

// The older and dated models are one setting for every service, so one switch after the models turns them on.
function olderLine(ready, to) {
  const hidden = ready.reduce((n, p) => n + hiddenIds(p).size, 0);
  return hidden ? [{ label: `Show ${hidden} older and dated models`, on: !!S.allModels, keep: true, run: () => switchOlder(to) }] : [];
}
function switchOlder(to) {
  S.allModels = !S.allModels; saveSettings(); closeMenu(); openModelMenu({ returnTo: to });
  // More models stand above the switch now, or fewer: the focus stays on the switch, wherever it went.
  const line = menuEl && menuEl.querySelector('[role=menuitemcheckbox]');
  if (line) { line.focus({ preventScroll: true }); line.scrollIntoView({ block: 'nearest' }); }
}

// More AI services lands on the first of them that is not added yet: Gemini, OpenRouter, or any AI by its address.
function openMoreServices() {
  const p = ['gemini', 'openrouter'].find(x => !ready(x));
  return p ? openKeyFor(p) : openSettingsAt('svcOwnAddress');
}
// Each line opens the field that it names, in Settings › Models & keys.
function addLines() {
  const key = I.key(16, 1.8);
  const lines = ['anthropic', 'openai', 'deepseek'].filter(p => !ready(p)).map(p => {
    const name = PROVIDERS[p].name;
    return { label: `Add ${article(name)} ${name} key`, icon: key, dialog: true, run: () => openKeyFor(p) };
  });
  lines.push({ label: 'More AI services…', sub: 'Gemini (free key), OpenRouter, or any AI by its address', icon: I.plus, dialog: true, run: openMoreServices });
  if (!ready('local')) lines.push({ label: 'Connect a local model', icon: key, dialog: true, run: () => openKeyFor('local') });
  return [{ heading: 'Add a service' }, ...lines];
}

// focus: 'first' opens it on Effort (from Back); else it opens on the model that answers now. returnTo: the button it
// was opened from, when that is not the model button.
export function openModelMenu(opts = {}) {
  const usable = ALL.filter(ready), names = usable.flatMap(p => modelList(p).map(m => m.name)), to = opts.returnTo;
  const twice = new Set(names.filter((n, i) => names.indexOf(n) !== i));
  const items = [{ label: 'Effort', right: levelOf().label, menu: true, keep: true, run: () => { closeMenu(); openEffortMenu(to); } }];
  usable.forEach(p => {
    items.push({ heading: PROVIDERS[p].name });
    if (!modelList(p).length) items.push({ label: 'No models found. Check the connection', dialog: true, run: () => openKeyFor(p) });
    else items.push(...modelLines(p, twice));
  });
  items.push(...olderLine(usable, to), ...addLines());
  openMenu($('modelBtn'), items, { alignRight: true, pick: true, note: NOTE, focus: opts.focus, ...openedFrom(to) });
}
export function wireModelButton() { $('modelBtn').addEventListener('click', () => openModelMenu()); }
