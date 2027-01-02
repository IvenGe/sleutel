// The conversation on screen: the messages of the open chat, its title, the jump to the latest message, and
// branching a chat. One message is drawn by ui/message.js.
import { I } from '../core/icons.js';
import { $, el, isSmall, uid } from '../core/dom.js';
import { app } from '../core/app.js';
import { on } from '../core/events.js';
import { answerOf, current, plainText, projectById } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { ready, S } from '../core/settings.js';
import { storedBlocks } from '../core/stored-rules.js';
import { copyRefs } from '../core/stored.js';
import { branchOf } from '../chat/versions.js';
import { toast } from './toast.js';
import { messageEl, refreshTail, unfold } from './message.js';
import { chatKey, headKey, settingsKey, tailKey } from './drawn.js';
import { openChat } from './navigation.js';
import { autosize } from './composer.js';
import { addFiles } from './attachments.js';
import { openChatMenu } from './sidebar.js';
import { paintAsides } from './asides.js';
import { paintFind } from './findbar.js';

// The title above the conversation opens the menu of the open chat, the same menu as its ⋯ in the list. It is wired
// once, when this module loads (the page is there by then); paintTop only says what it shows and whether it opens.
const titleBtn = $('topTitleBtn');
titleBtn.insertAdjacentHTML('beforeend', I.chev);
titleBtn.addEventListener('click', () => { const c = current(); if (c && !c.private) openChatMenu(c, titleBtn); });
// The title of the open chat, above the conversation and in the tab. On the start screen and in a private chat (which
// is not kept, so it has no menu) it is plain text. A chat archived or deleted from its title takes the title with it
// while the title has the focus: the focus goes to the message box, as when a dialog closes (on a phone nowhere, so
// that its keyboard stays down), and not to the top of the page. The tab's title starts with the number of chats that
// want to be looked at, '(2) ': a new result or a reply that ended while nobody looked (unread, features/notify.js), or a
// command that waits for Run or Skip (app.waiting); the open chat not while the tab is in view. In a project the title
// reads 'Project / Chat title', each part in a span of its own (index.html .top-proj, .top-sep, .top-chat): a long name
// of the project is cut short with …, so that the title of the chat stays in sight, and the slash between them stays
// whole.
export function paintTop() {
  const c = current(), pr = c && projectById(c.projectId), had = document.activeElement === titleBtn;
  const part = (cls, text) => { const s = el('span', cls); s.textContent = text; return s; };
  $('topTitle').replaceChildren(...(!c ? [] : pr ? [part('top-proj', pr.name), part('top-sep', ' / '), part('top-chat', c.title)] : [part('top-chat', c.title)]));
  const wants = new Set([...(app.chats || []).filter(x => x && x.unread).map(x => x.id), ...app.waiting]);
  if (c && !document.hidden) wants.delete(c.id);
  document.title = (wants.size ? `(${wants.size}) ` : '') + (!c ? 'Sleutel' : c.private ? 'Private chat – Sleutel' : `${c.title} – Sleutel`);
  titleBtn.disabled = !c || !!c.private;
  paintAsides(c);                                  // the chip of what a merge kept aside, next to the title (ui/asides.js)
  if (had && (titleBtn.disabled || !titleBtn.getClientRects().length)) { titleBtn.blur(); if (!isSmall()) $('input').focus(); }
}

// What the last draw put on the screen, so that the next one can keep what did not change (renderThread({ keep: true })):
// the chat it drew (the object: a pull that brings a change puts a new one in the list, core/sync.js), the key of that
// chat and of the context of the draw (ui/drawn.js), and for each message its element with the keys it was drawn with
// and the large strings its key met (its pictures). Only the last draw is held: a message that went lets go of its
// element and of those.
let shownChat = null, shownKey = '', shownCtx = '', kept = new Map();
// The epoch of what the drawing reads outside the chat: it goes up when that changed, and the next draw makes everything
// anew. The settings are written after every reply with usage (features/costs.js addSpend), so a write raises it only
// when the settings the drawing reads changed (settingsKey leaves out what is written while replies are made); the
// models that were checked and the road to Claude raise it always (Ask … instead reads them). A lock (the unlock dialog
// empties the key fields), chats deleted and a sign-out let go of everything drawn as well, as ui/markdown.js
// forgetDrawn lets go of what it made: nothing of a chat stays held here after it.
let epoch = 0, settingsAt = null;
const settingsMoved = () => { const k = settingsKey(S); if (k !== settingsAt) { settingsAt = k; epoch++; } };
const forget = () => { epoch++; shownChat = null; shownKey = ''; kept = new Map(); };
on('local-store', part => { if (part === 'settings') settingsMoved(); });
on('settings-replaced', settingsMoved);
on('model-checked', () => { epoch++; });
on('claude-route-known', () => { epoch++; });
on('keys-emptied', forget);
on('chats-deleted', forget);
on('leaving', forget);

// The conversation of the open chat. renderThread() draws every message anew, as the features that change something
// outside the messages want it (Read aloud, the memory offers, pictures, Compare, the plan, an edit box closed).
// renderThread({ keep: true }), which renderAll uses, keeps a message whose element shows what it would show now: the
// same message object at the same place with the same key, in the same chat drawn last, with nothing changed outside
// it. Its preview frames, Python boxes, loaded pictures, open steps and the focus stay. When only what stands under
// its text reads differently (the reply before the last once a question is sent, a question whose reply ended), that
// part alone is made anew (ui/message.js refreshTail). A reply that is still being written is drawn anew every time
// (chat/send.js paints it), and so is all of a private chat, of which nothing is kept.
export function renderThread(opts = {}) {
  const c = current(), main = $('main'), th = $('thread'), edit = editOpen(th, c), boxes = [...th.querySelectorAll(':scope > .edit-box')], focus = focusOn(th, c);
  main.classList.toggle('is-home', !c || !c.messages.length);
  if (settingsAt === null) settingsAt = settingsKey(S);
  // The theme of the page is part of what is drawn (features/visuals.js draws a diagram in the theme shown), and it
  // changes without a write of the settings when the device switches between light and dark (ui/theme.js applyTheme).
  const theme = document.documentElement.dataset.theme || '';
  const keeps = !!c && !c.private, key = keeps ? chatKey(c) : '', ctx = JSON.stringify([epoch, S.provider, S.model, ready(S.provider), theme]);
  const may = !!opts.keep && keeps && c === shownChat && th.dataset.chat === c.id && key === shownKey && ctx === shownCtx;
  // While KaTeX is not in (its script and its stylesheet, ui/markdown.js), a formula shows as written, and only a text
  // drawn again asks for KaTeX again (a load that failed is tried a minute later): a message that shows one is drawn
  // anew, as before, until KaTeX is there.
  const noMath = !(window.katex && typeof window.katex.renderToString === 'function' && document.querySelector('link[rel="stylesheet"][href$="/katex.min.css"]'));
  // First what stays: the element of a message with the same head key, also when what stands under its text is to be
  // made anew (a box drawn as plain text has no such part, and is drawn anew then). A reply that is still being written
  // has no key: its toJSON (chat/send.js keptAs) is not for the drawing. What the last key of a message met (mem) goes
  // with its element: a large picture is then compared whole with the one drawn.
  const had = may ? kept : new Map(), now = new Map(), plan = [], wanted = new Set();
  if (c) c.messages.forEach((m, i) => {
    const mine = keeps && !!m && typeof m === 'object' && !m.pending && typeof m.toJSON !== 'function';
    const was = mine ? had.get(m) : null, mem = { met: was ? was.met : null };
    const head = mine ? headKey(m, i, mem) : '', tail = mine ? tailKey(c, i) : '';
    const stays = !!was && was.head === head && !wanted.has(was.node) && (was.tail === tail || typeof was.node._tailFrom === 'number')
      && !(noMath && was.node.querySelector('code.math-src'));
    if (stays) wanted.add(was.node);
    plan.push({ m, i, head, tail, mine, met: mem.met, node: stays ? was.node : null, fresh: stays && was.tail !== tail });
  });
  // Then each message in its place, in order. A message drawn anew is put in the thread before the next one is drawn, as
  // before (features/python.js keeps the boxes of a code that is in the page, so a reply that holds the code of an earlier
  // one keeps both), and what stood in its place goes first. #thread is never emptied while something stays in it: an
  // element taken out of the page reloads its frames, and Python lets go of a box that is out of the page.
  if (!may) th.textContent = '';                 // nothing stays: emptied first, as before
  th.dataset.chat = c ? c.id : '';
  let at = th.firstChild;
  const skip = () => { while (at && !wanted.has(at)) { const next = at.nextSibling; at.remove(); at = next; } };
  for (const p of plan) {
    let node = p.node;
    if (node && p.fresh) {
      let done = false;
      try { done = refreshTail(node, c, p.m, p.i); } catch (e) { console.error('A message could not be drawn', e); }
      if (!done) { wanted.delete(node); node = null; }
    }
    skip();
    if (!node) node = drawn(c, p.m, p.i);
    // One that is out of the page (the question an edit box stands for) or out of order is put before the cursor.
    if (at === node) at = at.nextSibling; else th.insertBefore(node, at);
    if (p.mine) now.set(p.m, { node, head: p.head, tail: p.tail, met: p.met });
  }
  while (at) { const next = at.nextSibling; at.remove(); at = next; }
  if (keeps) { shownChat = c; shownKey = key; shownCtx = ctx; kept = now; } else { shownChat = null; shownKey = ''; kept = new Map(); }
  if (edit) edit.putBack();
  if (focus) focus.putBack();
  // A box that is not put back is done (its chat is not shown, its question is gone, or it was closed): the hold it had on
  // its chat ends (ui/versions.js), so that what waited for the chat comes in.
  for (const b of boxes) if (!b.isConnected && typeof b.release === 'function') b.release();
  // Busy while the reply of this chat is being written (chat/send.js, features/plan.js), and not while another chat is shown.
  th.setAttribute('aria-busy', String(!!c && !!app.streaming && app.streaming.chatId === c.id));
  paintTop();
  // Find in this chat (ui/findbar.js) makes its marks again from what is drawn now, or closes when another chat is shown.
  paintFind();
}
// One message that cannot be drawn (a saved chat with something in it that this version does not expect) does not
// take the others with it: it is shown as its plain text, in its own place, and what went wrong goes to the console.
function drawn(c, m, i) {
  try { return messageEl(c, m, i); }
  catch (e) {
    console.error('A message could not be drawn', e);
    const role = m && m.role === 'user' ? 'user' : 'assistant', box = el('div', `msg msg-${role} is-raw`), text = el('div', role === 'user' ? 'bubble' : 'prose');
    try { text.textContent = role === 'user' ? plainText(m) : answerOf(m); } catch { text.textContent = ''; }
    box.appendChild(text);
    // chat/send.js writes a reply in the making into these two.
    if (role === 'assistant') { const steps = el('div'); steps.hidden = true; box.prepend(steps); box._steps = steps; box._prose = text; }
    return box;
  }
}
// The focus on a button of a message (Copy reply, Edit message) when the same chat is drawn anew (news of it came, or the
// copy that waited while an edit box was open): the same button of the same message gets it back, so that a keyboard user
// keeps their place. A message can hold several buttons of one name (Send the result to Sleutel under each block of
// Python): the one at the same place among them gets it, else the first. The focus in an edit box is the box's own
// (editOpen).
function focusOn(th, c) {
  const a = document.activeElement;
  if (!c || th.dataset.chat !== c.id || !a || a === th || !th.contains(a) || a.closest('.edit-box')) return null;
  const msg = a.closest('#thread > *'), label = a.getAttribute('aria-label'), i = [...th.children].indexOf(msg);
  if (i < 0 || !label) return null;
  const named = box => [...box.querySelectorAll(`[aria-label="${CSS.escape(label)}"]`)], nth = Math.max(0, named(msg).indexOf(a));
  return {
    putBack() {
      if (document.activeElement && document.activeElement !== document.body) return;
      const at = th.children[i], all = at ? named(at) : [], again = all[nth] || all[0];
      if (again) again.focus({ preventScroll: true });
    },
  };
}
// The boxes in which questions are edited (ui/versions.js) stand in the place of those questions. The thread is drawn
// anew for every change, also for news from the server about this very chat (the echo of what this device sent, which
// comes as a new copy of the chat): each box stays where it was, with what was typed in it, the cursor, and the place
// on the screen. More than one question can be edited at once. A box goes with the chat it was opened in, and when its
// question is gone: the question it was opened on is kept with the box (versions.js sets box.question to questionKey
// when it opens it, and to null when it is done); a box without one is kept while a question stands in its place.
// The box of the last reply (ui/versions.js editReply, marked data-edits="reply") is kept in the same way while a reply
// stands in its place, also once the chat went on after it (a message sent from the message box while the box is open):
// what was typed in it stays, and its Save says that the reply is no longer the last one.
function editOpen(th, c) {
  if (!c || th.dataset.chat !== c.id) return null;
  const kids = [...th.children], scroll = $('scroll'), top = scroll.scrollTop;
  const open = [...th.querySelectorAll(':scope > .edit-box textarea')].map(ta => {
    const box = ta.closest('.edit-box'), sel = [ta.selectionStart, ta.selectionEnd, ta.selectionDirection];
    return { box, ta, sel, i: kids.indexOf(box), had: document.activeElement === ta, inner: ta.scrollTop };
  });
  if (!open.length) return null;
  return {
    putBack() {
      for (const { box, ta, i, had, sel, inner } of open) {
        const at = th.children[i];
        const reply = box.dataset.edits === 'reply';
        if (!at || !c.messages[i] || c.messages[i].role !== (reply ? 'assistant' : 'user')) continue;
        if (box.question !== undefined && questionKey(c, i) !== box.question) continue;
        at.replaceWith(box); ta.scrollTop = inner; scroll.scrollTop = top;
        if (had) { ta.focus({ preventScroll: true }); ta.setSelectionRange(...sel); }
      }
    },
  };
}
// The question a box stands for: its text, and the version each message before it shows. Another version of an earlier
// message brings other messages after it, also when a question stands at the same place: the box goes then, so that
// what was typed in it is not sent as an edit of that question.
export const questionKey = (c, i) => JSON.stringify([plainText(c.messages[i]), c.messages.slice(0, i).map(m => m.versions ? [m.vi, m.versions.length] : 0)]);
export const nearBottom = () => { const s = $('scroll'); return s.scrollHeight - s.scrollTop - s.clientHeight < 90; };
export const toBottom = () => { const s = $('scroll'); s.scrollTop = s.scrollHeight; paintJump(); };
// Floating "jump to latest" button: shown when you have scrolled up in a chat, just above the message box. In a short
// window (a phone held sideways, 400% zoom) its top stays 8 px under the top bar at least, and while the conversation is
// under 90 px high it waits: it would cover the little there is to read.
const JUMP_ROOM = 90;
// A window that gets shorter or taller (the keyboard of a phone comes up or goes, a zoom) moves the message box and the
// room under the top bar, where the width of the conversation, which ui/events.js watches, need not change: the button
// follows the window too. Before the chats are read there is no chat to jump in.
addEventListener('resize', () => { if (app.chats) paintJump(); });
export function paintJump() {
  const c = current(), b = $('jumpDown'), s = $('scroll'); if (!b) return;
  b.hidden = !c || !c.messages.length || nearBottom() || (!!s && s.clientHeight < JUMP_ROOM);
  if (b.hidden) return;
  const cw = document.querySelector('.composer-wrap'), main = $('main'), bar = main && main.querySelector(':scope > .topbar');
  const below = (cw ? cw.offsetHeight : 130) + 14, most = main && bar ? main.clientHeight - (bar.offsetTop + bar.offsetHeight) - 8 - b.offsetHeight : below;
  b.style.setProperty('--jump-bottom', Math.max(0, Math.min(below, most)) + 'px');
}
// One's own questions, one after another (Alt+↑ and Alt+↓, ui/shortcuts.js): the question above (dir -1) or below (dir 1)
// the top of the conversation goes to the top and gets the focus, so that a screen reader reads it; a long one folded
// behind Show more (ui/message.js) is opened first. A question whose top is at the top of the conversation already (up to
// the room it keeps above itself, its scroll-margin-top) is neither above nor below it. From a question that has the
// focus and is in sight, or that a step sent on its way (its smooth scroll has not ended, and was not scrolled away
// from), the step goes to the question before or after it, also where the end of the conversation keeps that one from
// reaching the top. Says whether it went anywhere. The steps of a work plan and the question of Continue stand in the
// place of a question (.msg-user.is-step), but they are Sleutel's words: the keys pass them by.
let stepped = null;
export function stepQuestion(dir) {
  const s = $('scroll'), qs = s ? [...$('thread').querySelectorAll(':scope > .msg-user:not(.is-step)')] : [];
  if (!qs.length) return false;
  const a = document.activeElement, from = qs.indexOf(a), box = s.getBoundingClientRect();
  const inSight = n => { const r = n.getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; };
  const onWay = !!stepped && stepped.node === a && s.scrollTop >= Math.min(stepped.from, stepped.to) - 2 && s.scrollTop <= Math.max(stepped.from, stepped.to) + 2;
  let to;
  if (from >= 0 && (inSight(a) || onWay)) to = qs[from + dir];
  else {
    const room = parseFloat(getComputedStyle(qs[0]).scrollMarginTop) || 0, top = n => n.getBoundingClientRect().top;
    to = dir < 0 ? qs.filter(q => top(q) < box.top - 4).pop() : qs.find(q => top(q) > box.top + room + 4);
  }
  if (!to) return false;
  goToQuestion(to);
  return true;
}
// A question to the top of the conversation with the focus (smoothly, unless motion is reduced), opened when it is folded.
export function goToQuestion(node) {
  const folded = node.querySelector('.bubble.is-folded');
  if (folded) unfold(folded);
  const s = $('scroll'), still = document.documentElement.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const room = parseFloat(getComputedStyle(node).scrollMarginTop) || 0;
  const to = Math.max(0, Math.min(s.scrollHeight - s.clientHeight, s.scrollTop + node.getBoundingClientRect().top - s.getBoundingClientRect().top - room));
  stepped = { node, from: s.scrollTop, to };
  s.scrollTo({ top: to, behavior: still ? 'instant' : 'smooth' });
  focusQuestion(node);
}
// The focus on a question that a key or a line of Questions in this chat brought there, with its ring (.is-stepped,
// index.html): Chrome does not count a key with Alt for :focus-visible when the focus before it came from the mouse. The
// ring goes with that focus; a click on the question gives none.
const unring = e => e.currentTarget.classList.remove('is-stepped');
export function focusQuestion(node) {
  node.tabIndex = -1;
  node.classList.add('is-stepped');
  node.addEventListener('blur', unring, { once: true });
  node.focus({ preventScroll: true });
}
/* ---- branch a chat: a new chat with the messages up to and including index i ---- */
// The files the chat keeps on the Sleutel server get copies of their own for the branch first (core/stored.js copyRefs),
// so that the branch keeps them when the first chat is deleted; a toast says so while that takes a moment. A file that
// could not be copied is shared with the first chat, and the toast says that too. draft is the typed text of the
// question it was branched before, which goes into the message box of the new chat; pasted its pasted texts
// ([{ name, text }]), which come back there as the chips a paste makes (ui/attachments.js addFiles with pasted: Put it in
// the box works on them), so that the question can be edited and sent as it was written.
let branching = false;
const WHY_NOT = { full: 'there is no room for it on the Sleutel server', gone: 'it is no longer on the Sleutel server' };
export async function branchChat(chat, i, draft, pasted = []) {
  if (app.streaming && app.streaming.chatId === chat.id) { toast('Wait until the reply is finished'); return; }
  if (branching) return;
  let nc = branchOf(chat, i, uid(), Date.now()), failed = [];
  if (storedBlocks(nc).length) {
    branching = true;
    const slow = setTimeout(() => toast('Copying the attached files on the Sleutel server…'), 600);
    try { ({ chat: nc, failed } = await copyRefs(nc)); } catch { failed = []; } finally { clearTimeout(slow); branching = false; }
  }
  app.chats.push(nc); saveChats(); openChat(nc.id);
  const edits = !!draft || pasted.length > 0;
  if (pasted.length) addFiles(pasted.map(p => new File([p.text], p.name, { type: 'text/plain' })), { pasted: true });
  if (edits) { const inp = $('input'); inp.value = draft || ''; autosize(); inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  const one = failed.length === 1, kept = failed.length
    ? ` ${failed.map(f => f.name).join(', ')} could not be copied (${WHY_NOT[failed[0].kind] || 'the Sleutel server could not be reached'}), so the branch shows ${one ? 'it' : 'them'} only as long as the first chat keeps ${one ? 'it' : 'them'}.` : '';
  const said = edits ? 'Branched. Edit your message and send it' : 'Branched into a new chat';
  toast(kept ? said + '.' + kept : said);
}
// The / command that branches the open chat after its last message.
export const branchCommand = { name: 'branch', note: 'copy this chat into a new one and continue there', run: ({ chat }) => { if (chat && chat.messages.length) branchChat(chat, chat.messages.length - 1); else toast('Start a chat first'); } };
