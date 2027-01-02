// Comparing models: the same question answered by one or two other models, under the buttons of the reply.
import { I } from '../core/icons.js';
import { $, el, isSmall, uid } from '../core/dom.js';
import { ALL, keyOfModel, PROVIDERS } from '../core/providers.js';
import { app, holdChat, holdWork } from '../core/app.js';
import { ready, S } from '../core/settings.js';
import { answerOf, current } from '../core/chats.js';
import { saveChats, saveSettings } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { modelList, modelName } from '../chat/models.js';
import { signedOutWhy } from '../chat/api.js';
import { tellNews } from '../chat/send.js';
import { renderProse } from '../ui/markdown.js';
import { nearBottom, renderThread, toBottom } from '../ui/thread.js';
import { copyText } from '../files/save.js';
import { cameMasked, maskOn, readAll, unmaskText } from './mask.js';
import { askOnce, canRead, svcName } from './council.js';
import { stripMemory } from './memory.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';
import { selectEl, setStatus, settingRow, switchEl } from '../ui/controls.js';
import { saveSetting } from '../ui/settings-save.js';

const cmpKey = k => { const c = k.indexOf('::'); return { prov: k.slice(0, c), model: k.slice(c + 2) }; };
// The chosen models that answer next to the chat model (prov, model) in chat: those of a service that is ready, other than
// the chat model itself, and with Privacy mask on (masked) only those of its service or the local model. The send, the
// pill and the menu go by this one list.
const usable = (prov, model, chat, masked = S.mask.on) => (S.compare.models || []).map(cmpKey).filter(x => ALL.includes(x.prov) && ready(x.prov)
  && !(x.prov === prov && x.model === model) && (!masked || x.prov === prov || x.prov === 'local') && canRead(x.prov, chat));
// Why Compare models, switched on, asks no other model in chat: '' when it does. A model that is picked but cannot answer
// says why: its service is not set up (no key, no local model), or it cannot read what the chat holds.
const and = l => l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}` : l[0];
function idleWhy(chat) {
  if (usable(S.provider, S.model, chat).length) return '';
  if (usable(S.provider, S.model, chat, false).length) return 'Paused while Privacy mask is on: only models of the same service or your local model are asked';
  const picked = (S.compare.models || []).map(cmpKey).filter(x => !(x.prov === S.provider && x.model === S.model));
  if (!picked.length) return 'Pick one or two models to compare with';
  const names = l => [...new Set(l.map(x => PROVIDERS[x.prov].onDevice ? 'your local model' : PROVIDERS[x.prov].name))];
  const off = names(picked.filter(x => ALL.includes(x.prov) && !ready(x.prov)));
  const blind = names(picked.filter(x => ALL.includes(x.prov) && ready(x.prov) && !canRead(x.prov, chat)));
  const why = [off.length ? `${and(off)} ${off.length > 1 ? 'are' : 'is'} not set up in Settings` : '',
    picked.some(x => !ALL.includes(x.prov)) ? 'an AI service was removed from Settings' : '',
    blind.length ? `${and(blind)} cannot read the pictures or PDFs in this chat` : ''].filter(Boolean);
  return `The model${picked.length > 1 ? 's' : ''} you picked cannot answer now: ${why.join(', and ')}`;
}

// The answers being written on this page now, by the id of their card. A card that says it is being written and is not
// among them was cut off: the page was loaded again, or another device wrote it.
const live = new Set();
// Whether the page is being left or loaded again. Its requests then fail as if the connection were gone; such a card is
// left as it is, being written, and says 'Stopped.' when the chat is shown again.
let leaving = false, watching = false;
function watchLeaving() {
  if (watching) return;
  watching = true;
  for (const ev of ['beforeunload', 'pagehide']) addEventListener(ev, () => { leaving = true; });
  addEventListener('pageshow', () => { leaving = false; });
}
// The card with this id in a chat, also in an earlier version of a reply.
function cardIn(chat, id) {
  for (const m of chat.messages) for (const x of [m, ...(m.versions || []).flat()]) { const c = (x.compare || []).find(y => y.id === id); if (c) return c; }
  return null;
}
// The other models get the same question as the chat model. Their answers come once the reply is done. Until the last
// one is in, the chat is busy (core/app.js holdChat): a newer copy of it from another device waits. An answer goes into
// the card of the chat as it is when it comes, found by its id, should another copy have taken its place all the same.
// Each answer on its way is work of the page (core/app.js holdWork), from its request to its end: the screen of the
// device stays on until the last one is in (features/awake.js).
export function startCompare(chat, msg, sendChat, sys, prov, model, signal) {
  const list = usable(prov, model, chat).slice(0, 2);
  if (!list.length) return;
  msg.compare = list.map(x => ({ id: uid(), prov: x.prov, model: x.model, text: '', busy: true }));
  watchLeaving();
  let left = msg.compare.length;
  const release = holdChat(chat.id, 'compare');
  msg.compare.forEach(c => {
    live.add(c.id);
    const letGo = holdWork('compare');
    const done = got => {
      try {
        live.delete(c.id);
        if (leaving) return;
        const now = app.chats.find(x => x.id === chat.id), there = now && now !== chat ? cardIn(now, c.id) : null;
        for (const card of [c, there]) if (card) { delete card.busy; Object.assign(card, got); }
        if (!now) return;
        saveChats();
        if (app.currentId === now.id && !msg.pending) {
          const stick = nearBottom(); renderThread(); if (stick) toBottom();
          // The thread is no live region (index.html): the other model's answer is said in the status line outside it.
          const said = String(got.text || '').replace(/\s+/g, ' ').trim(), name = modelName(c.prov, c.model);
          tellNews(now.id, got.error ? `${name} could not answer: ${got.error}` : `${name} answered too: ${said.length > 300 ? said.slice(0, 300).trimEnd() + '…' : said}`);
        }
      } finally { letGo(); if (--left === 0) release(); }
    };
    // What the answer took is kept on its card (usage), for what the chat cost (core/prices.js chatCost).
    const tally = { n: 0, in: 0, out: 0 }, usage = () => tally.in || tally.out ? { usage: { in: tally.in, out: tally.out, ...(tally.cr ? { cr: tally.cr } : {}), ...(tally.cw ? { cw: tally.cw } : {}) } } : {};
    askOnce(chat, sendChat, c.prov, c.model, sys, signal, 8000, tally)
      // An answer of a service under the mask came back with placeholders, like the reply (features/mask.js cameMasked);
      // one of the local model did not, and is read for names once it is chosen. With the mask off it gets no mark.
      .then(t => { const text = stripMemory(unmaskText(chat, t)); done({ text, ...usage(), ...(maskOn(chat, c.prov) ? { masked: readAll(signal) } : {}), ...(text ? {} : { error: 'No answer came back.' }) }); })
      // A card has no Retry and no Reload: its words name neither (chat/api.js signedOutWhy).
      .catch(e => done({ error: e.name === 'AbortError' ? 'Stopped.' : signedOutWhy(e, c.prov) }));
  });
}
// The answers of the other models, after the buttons of the reply: a quiet heading, then a card for each model, with its
// answer and buttons of its own. An answer can be copied, and chosen to go on with; one that is being written, failed or
// was cut off says so, and is not offered.
export function compareEl(chat, m) {
  const w = el('div', 'cmp'), head = el('div', 'cmp-head'), grid = el('div', 'cmp-grid'), n = m.compare.length;
  head.id = 'cmp-' + uid(); head.textContent = n === 1 ? 'Same question, other model' : 'Same question, other models';
  w.setAttribute('role', 'group'); w.setAttribute('aria-labelledby', head.id);
  m.compare.forEach((c, k) => {
    const card = el('div', 'cmp-card'), h = el('div', 'cmp-name'), body = el('div', 'prose cmp-body');
    h.id = 'cmp-' + uid(); card.setAttribute('role', 'group'); card.setAttribute('aria-labelledby', h.id);
    h.textContent = modelName(c.prov, c.model) + (c.prov !== (m.provider || S.provider) ? ` · ${svcName(c.prov)}` : '');
    const busy = c.busy && live.has(c.id), error = c.error || (c.busy && !busy ? 'Stopped.' : '');
    if (busy) body.innerHTML = '<span class="live-dot"></span>&nbsp; Writing…';
    else if (error) { body.textContent = error; body.classList.add('is-err'); }
    else renderProse(body, c.text, true);
    card.append(h, body);
    if (!busy && !error && c.text) {
      const row = el('div', 'cmp-actions'), use = el('button', 'btn'), copy = el('button', 'btn', I.copy + '<span>Copy</span>');
      use.type = 'button'; use.textContent = 'Use this answer'; use.addEventListener('click', () => pickCompare(chat, m, k));
      copy.type = 'button'; copy.addEventListener('click', () => copyText(c.text, copy, 'Copy'));
      row.append(use, copy); card.appendChild(row);
    }
    grid.appendChild(card);
  });
  w.append(head, grid); return w;
}
// For the parts after the row of buttons under a reply (a list that main.js gives to ui/message.js).
export const comparePart = ({ chat, m }) => m.compare && m.compare.length ? compareEl(chat, m) : null;
// The answer in card k becomes the reply, and the reply takes its place among the cards: as an answer to choose again,
// or, when it was none (it failed, or came back empty), as what happened to it. What each took goes with it (usage), so
// the chat costs what it did. Done on the chat as it is now, which may be a new copy since the cards were drawn.
function pickCompare(chat0, m0, k) {
  if (app.streaming) { toast('Wait until the reply is finished'); return; }
  const chat = app.chats.find(x => x.id === chat0.id), at = chat0.messages.indexOf(m0), m = chat && chat.messages[at];
  const was = m0.compare[k], c = m && m.compare && m.compare[k];
  if (!c || (was.id ? c.id !== was.id : c.prov !== was.prov || c.model !== was.model) || c.busy || c.error || !c.text) return;
  // Whether an answer came back under the mask is kept only where the mask was at work: with the mask on, or for an
  // answer that has the mark already or came back under the mask. Otherwise there is nothing to keep.
  const marks = S.mask.on || m.masked !== undefined || c.masked !== undefined || cameMasked(m), text = answerOf(m);
  const old = { id: uid(), prov: m.provider || S.provider, model: m.model, text, ...(marks ? { masked: cameMasked(m) } : {}),
    ...(text.trim() && !m.error ? {} : { text: '', error: m.error || (m.stopped ? 'Stopped.' : 'No answer came back.') }), ...(m.usage ? { usage: m.usage } : {}) };
  m.content = [{ type: 'text', text: c.text }]; m.provider = c.prov; m.model = c.model; if (marks) m.masked = !!c.masked; else delete m.masked;
  delete m.usage; delete m.stopReason; delete m.error; delete m.stopped; delete m.reasoning; delete m.effort;
  if (c.usage) m.usage = c.usage;
  m.compare[k] = old; chat.updatedAt = Date.now(); saveChats(); renderThread(); toast(`Continuing with ${modelName(c.prov, c.model)}`);
  // The button is gone with the card it was in: the keyboard goes on from the card drawn in its place, on its Use this
  // answer (the reply before, to choose again; not a button of a code block in it), or else from the buttons of the reply;
  // without those, from the message box (on a phone nowhere, so that its keyboard stays down).
  const th = $('thread'), msg = th.dataset.chat === chat.id ? th.children[at] : null, card = msg && msg.querySelectorAll('.cmp-card')[k];
  const to = (card && card.querySelector('.cmp-actions button')) || (msg && msg.querySelector('.msg-actions button'));
  if (to) to.focus({ preventScroll: true }); else if (!isSmall()) $('input').focus({ preventScroll: true });
}
// The line of the + menu that opens the menu of Compare models.
export const compareEntry = () => ({ label: 'Compare models', sub: 'Other models answer the same question, under the reply', icon: I.cols, right: S.compare.on ? 'On' : '', menu: true, run: openCompareMenu });
// Compare models as a pill. While it asks no other model for the next message, the pill is greyed out and says why.
export const comparePill = ({ chat }) => {
  if (!S.compare.on) return null;
  const why = idleWhy(chat);
  return { text: 'Compare', off: !!why, title: why || 'Other models answer too, side by side', remove() { S.compare.on = false; saveSettings(); renderModes(); } };
};
// The / command that switches Compare models. Switched on with nothing to compare with, it opens the menu to pick a model.
export const compareCommand = { name: 'compare', note: 'turn Compare models on or off', run: () => { S.compare.on = !S.compare.on; saveSettings(); renderModes(); toast(S.compare.on ? 'Compare models on' : 'Compare models off'); if (S.compare.on && !(S.compare.models || []).length) openCompareMenu(); } };
// Picks a model to compare with, or puts it back; a third one takes the place of the first. Picking one switches
// comparing on.
function toggleModel(key) {
  const chosen = S.compare.models || [], l = chosen.filter(x => x !== key);
  if (!chosen.includes(key)) { l.push(key); if (l.length > 2) l.shift(); S.compare.on = true; }
  S.compare.models = l;
}
// Each line is a switch: comparing itself, and each model to compare with.
export function openCompareMenu() {
  const chosen = S.compare.models || [], items = [
    { label: 'Compare models', icon: I.cols, on: !!S.compare.on, run: () => { S.compare.on = !S.compare.on; saveSettings(); renderModes(); openCompareMenu(); } },
    { heading: `Compare ${modelName(S.provider, S.model) || 'your chat model'} with (up to 2)` }];
  ALL.filter(ready).forEach(p => modelList(p).forEach(m => { const key = keyOfModel(p, m.id); if (p === S.provider && m.id === S.model) return;
    items.push({ label: m.name, sub: PROVIDERS[p].name + (S.mask.on && p !== S.provider && p !== 'local' ? ' · paused while Privacy mask is on' : ''), on: chosen.includes(key),
      run: () => { toggleModel(key); saveSettings(); renderModes(); openCompareMenu(); } }); }));
  // While it is on and asks no other model, the menu says why at its top: a toast would stand under the menu on a computer.
  subMenu(items.slice(0, 80), { intro: S.compare.on ? idleWhy(current()) : '',
    note: 'Your chat model answers as usual; the chosen models answer the same question next to it.'
      + ' With Privacy mask on, only models of the same service (or your local model) are asked.' });
}

/* ---- its part of Settings (Modes › Compare models): the same switch, and the models to compare with ---- */
const ON = { label: 'Compare models', el: { id: 'cmpOn' }, get: () => !!S.compare.on, set: v => { S.compare.on = !!v; renderModes(); paintIdle(); } };
// The two places of 'Compare with', each a select. Choosing in one keeps the other, unless it is the same model.
const WITH = [0, 1].map(k => ({ label: 'Compare with', el: { id: 'cmpWith' + (k + 1) }, get: () => (S.compare.models || []).slice(),
  set: v => { S.compare.models = v; renderModes(); paintWith(); } }));
const placed = (k, key) => { const l = (S.compare.models || []).slice(0, 2); l[k] = key; return [...new Set(l.filter(Boolean))]; };
// Every model of a service that is ready, but the chat model; a chosen one that cannot be used now is named all the same.
function withOptions(cur) {
  const opts = [['', 'None']];
  ALL.filter(ready).forEach(p => modelList(p).forEach(m => { const key = keyOfModel(p, m.id); if (key !== cur && p === S.provider && m.id === S.model) return; opts.push([key, `${m.name} · ${PROVIDERS[p].name}`]); }));
  if (cur && !opts.some(([v]) => v === cur)) { const x = cmpKey(cur); opts.push([cur, `${modelName(x.prov, x.model) || x.model} · not available now`]); }
  return opts;
}
// The selects show the models as they are now, and the line under them why none is asked.
function paintWith() {
  const l = S.compare.models || [];
  [0, 1].forEach(k => { const s = document.getElementById('cmpWith' + (k + 1)); if (s) s.value = l[k] || ''; });
  paintIdle();
}
function paintIdle() { const line = document.getElementById('cmpIdle'); if (line) setStatus(line, 'warn', S.compare.on ? idleWhy(current()) : ''); }
function fillCompare(box) {
  box.textContent = '';
  box.appendChild(settingRow({ name: 'Compare models', desc: 'Other models answer the same question, under the reply.',
    control: switchEl({ id: 'cmpOn', checked: !!S.compare.on, onChange: v => saveSetting(ON, v) }) }).row);
  const l = S.compare.models || [];
  const sel = k => selectEl({ id: 'cmpWith' + (k + 1), value: l[k] || '', options: withOptions(l[k]), label: k ? 'Compare with, second model' : 'Compare with, first model',
    onChange: v => saveSetting(WITH[k], placed(k, v)) });
  box.appendChild(settingRow({ name: 'Compare with', desc: 'Up to 2 models.', control: [sel(0), sel(1)], status: 'cmpIdle' }).row);
  paintIdle();
}
export const compareSettings = { box: 'setCompare', holds: [/^cmp/], fill: fillCompare };
