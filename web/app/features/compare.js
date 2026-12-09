// Comparing models: the same question answered by a second model, side by side.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { ALL, keyOfModel, PROVIDERS } from '../core/providers.js';
import { app } from '../core/app.js';
import { ready, S } from '../core/settings.js';
import { answerOf } from '../core/chats.js';
import { saveChats, saveSettings } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { modelList, modelName } from '../chat/models.js';
import { explain } from '../chat/api.js';
import { renderProse } from '../ui/markdown.js';
import { nearBottom, renderThread, toBottom } from '../ui/thread.js';
import { cameMasked, maskOn, readAll, unmaskText } from './mask.js';
import { askOnce, canRead, svcName } from './council.js';
import { stripMemory } from './memory.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';

const cmpKey = k => { const c = k.indexOf('::'); return { prov: k.slice(0, c), model: k.slice(c + 2) }; };
export function startCompare(chat, msg, sendChat, sys, prov, model, signal) {
  const list = (S.compare.models || []).map(cmpKey).filter(x => ALL.includes(x.prov) && ready(x.prov) && !(x.prov === prov && x.model === model) && (!S.mask.on || x.prov === prov || x.prov === 'local') && canRead(x.prov, chat)).slice(0, 2);
  if (!list.length) return;
  msg.compare = list.map(x => ({ prov: x.prov, model: x.model, text: '', busy: true }));
  msg.compare.forEach(c => {
    askOnce(chat, sendChat, c.prov, c.model, sys, signal, 8000)
      // An answer of a service under the mask came back with placeholders, like the reply (features/mask.js cameMasked);
      // one of the local model did not, and is read for names once it is chosen. With the mask off it gets no mark.
      .then(t => { c.text = stripMemory(unmaskText(chat, t)); if (maskOn(chat, c.prov)) c.masked = readAll(signal); if (!c.text) c.error = 'No answer came back.'; })
      .catch(e => { c.error = e.name === 'AbortError' ? 'Stopped.' : explain(e, c.prov); })
      .finally(() => { delete c.busy; if (app.chats.includes(chat)) { saveChats(); if (app.currentId === chat.id && !msg.pending) { const stick = nearBottom(); renderThread(); if (stick) toBottom(); } } });
  });
}
export function compareEl(chat, m) {
  const w = el('div', 'cmp'), head = el('div', 'cmp-head'), grid = el('div', 'cmp-grid');
  head.textContent = `Above: ${modelName(m.provider || S.provider, m.model)}. The same question to ${m.compare.length === 1 ? 'another model' : m.compare.length + ' other models'}; pick the best answer to continue with it.`;
  m.compare.forEach((c, k) => {
    const card = el('div', 'cmp-card'), h = el('div', 'cmp-name'), body = el('div', 'prose cmp-body');
    h.textContent = modelName(c.prov, c.model) + (c.prov !== (m.provider || S.provider) ? ` · ${svcName(c.prov)}` : '');
    if (c.busy) body.innerHTML = '<span class="live-dot"></span>&nbsp; Writing…';
    else if (c.error) { body.textContent = c.error; body.classList.add('is-err'); }
    else renderProse(body, c.text, true);
    card.append(h, body);
    if (!c.busy && !c.error) { const use = el('button', 'btn'); use.type = 'button'; use.textContent = 'Use this answer'; use.addEventListener('click', () => pickCompare(chat, m, k)); card.appendChild(use); }
    grid.appendChild(card);
  });
  w.append(head, grid); return w;
}
// For the parts under a reply (a list that main.js gives to ui/message.js): the answers of the other models.
export const comparePart = ({ chat, m }) => m.compare && m.compare.length ? compareEl(chat, m) : null;
function pickCompare(chat, m, k) {
  if (app.streaming) { toast('Wait until the reply is finished'); return; }
  // Whether an answer came back under the mask is kept only where the mask was at work: with the mask on, or for an
  // answer that has the mark already or came back under the mask. Otherwise there is nothing to keep.
  const c = m.compare[k], marks = S.mask.on || m.masked !== undefined || c.masked !== undefined || cameMasked(m);
  const old = { prov: m.provider || S.provider, model: m.model, text: answerOf(m), ...(marks ? { masked: cameMasked(m) } : {}) };
  m.content = [{ type: 'text', text: c.text }]; m.provider = c.prov; m.model = c.model; if (marks) m.masked = !!c.masked; else delete m.masked;
  delete m.usage; delete m.stopReason; delete m.error; delete m.reasoning; delete m.effort;
  m.compare[k] = old; chat.updatedAt = Date.now(); saveChats(); renderThread(); toast(`Continuing with ${modelName(c.prov, c.model)}`);
}
// The line of the + menu that opens the menu of Compare models.
export const compareEntry = () => ({ label: 'Compare models', sub: 'Other models answer the same question, under the reply', icon: I.cols, right: S.compare.on ? 'On' : '', menu: true, run: openCompareMenu });
// Compare models as a pill.
export const comparePill = () => S.compare.on && { text: 'Compare', title: 'Other models answer too, side by side', remove() { S.compare.on = false; saveSettings(); renderModes(); } };
// The / command that switches Compare models. Switched on with nothing to compare with, it opens the menu to pick a model.
export const compareCommand = { name: 'compare', note: 'turn Compare models on or off', run: () => { S.compare.on = !S.compare.on; saveSettings(); renderModes(); toast(S.compare.on ? 'Compare models on' : 'Compare models off'); if (S.compare.on && !(S.compare.models || []).length) openCompareMenu(); } };
export function openCompareMenu() {
  const chosen = S.compare.models || [], items = [
    { label: 'Compare models', icon: I.cols, checked: S.compare.on, run: () => { S.compare.on = !S.compare.on; if (S.compare.on && !chosen.length) toast('Pick one or two models to compare with'); saveSettings(); renderModes(); openCompareMenu(); } },
    { heading: `Compare ${modelName(S.provider, S.model) || 'your chat model'} with (up to 2)` }];
  ALL.filter(ready).forEach(p => modelList(p).forEach(m => { const key = keyOfModel(p, m.id); if (p === S.provider && m.id === S.model) return;
    items.push({ label: m.name, sub: PROVIDERS[p].name + (S.mask.on && p !== S.provider && p !== 'local' ? ' · paused while Privacy mask is on' : ''), checked: chosen.includes(key),
      run: () => { const l = (S.compare.models || []).filter(x => x !== key); if (!chosen.includes(key)) { l.push(key); if (l.length > 2) l.shift(); S.compare.on = true; } S.compare.models = l; saveSettings(); renderModes(); openCompareMenu(); } }); }));
  subMenu(items.slice(0, 80), { note: 'Your chat model answers as usual; the chosen models answer the same question next to it. With Privacy mask on, only models of the same service (or your local model) are asked.' });
}
// Its part of Settings (Modes › Compare models). What it shows comes later; until then its section is left out.
export const compareSettings = { box: 'setCompare' };
