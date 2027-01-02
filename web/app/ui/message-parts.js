// What a message has without any feature: the buttons under it (copy, edit, branch, download, retry), the switch
// between its versions, the count of tokens, and the sources and notes under a reply. main.js puts them in the lists
// of ui/message.js, between what the features add. Each is a function of the message that gives an element or
// nothing, as that module describes.
import { I } from '../core/icons.js';
import { $, el, isSmall } from '../core/dom.js';
import { app } from '../core/app.js';
import { EFFORTS, PROVIDERS } from '../core/providers.js';
import { answerOf, plainText } from '../core/chats.js';
import { pastedText } from '../core/message.js';
import { priceText, replyCost, roughCost } from '../core/prices.js';
import { S } from '../core/settings.js';
import { b64ToBytes, blockKind, fileBody, isStored, kindOf, saveName, thumbOf } from '../core/stored-rules.js';
import { bytesOf, inMemory, materialize, whyNot } from '../core/stored.js';
import { confirmDialog, toast } from './toast.js';
import { openMenu } from './menu.js';
import { openPanel, pbtn } from './panel.js';
import { keptBytes } from './attachments.js';
import { hostOf } from './steps.js';
import { screenWorking } from './step-lines.js';
import { modelName } from '../chat/models.js';
import { errorKindOf, withoutRetry } from '../chat/api.js';
import { continueReply, retry } from '../chat/send.js';
import { canContinue } from '../chat/cutoff.js';
import { copyRich, copyText, mdToPage, saveAll, saveAs, saveFile, slug } from '../files/save.js';
import { proseHtml } from './markdown.js';
import { actButton } from './message.js';
import { branchChat } from './thread.js';
import { editMessage, editReply, versionSwitchEl } from './versions.js';
import { openModelMenu } from './modelmenu.js';
import { openKeyFor, openSettingsAt } from './settings.js';

/* ---- the files sent with a question ---- */
// A picture shows small, and opens whole in a panel with Download; any other file shows its name, which downloads it.
// A file kept on the Sleutel server (core/stored.js) shows the small picture its reference carries at once, and its
// bytes are fetched only when it is opened or downloaded. A file whose bytes this page does not have (one the storage
// of this browser could not keep, one the services cannot read that was attached before this page was loaded) shows
// its name only, as before.
// Each button has an id of its own, the chat, the place of the question and of the file in it: when the conversation is
// drawn anew while the panel of a picture is open, the focus comes back to the button drawn in its place (ui/dialog.js).
// A text pasted into the question has no chip here: it shows as a fold under the bubble, whose Download saves it
// (ui/message.js pastedEl).
export function questionFiles({ chat, m, i }) {
  const files = m.content.filter(b => b && b.fileName), shown = files.filter(b => pastedText(b) === null); if (!shown.length) return null;
  const fw = el('div', 'msg-files');
  files.forEach((b, k) => { if (pastedText(b) !== null) return; const x = fileEl(b); if (x.tagName === 'BUTTON') x.id = `file-${chat.id}-${i}-${k}`; fw.appendChild(x); });
  return fw;
}
const inlineSrc = b => b.source && typeof b.source.data === 'string' ? `data:${b.source.media_type};base64,${b.source.data}` : '';
const isPicture = b => blockKind(b) === 'image' && (isStored(b) || !!inlineSrc(b));
// Whether the bytes of a file can be had: from the server, from the chat, or (a file the services cannot read) from
// what this page kept of it while it is open.
const canSave = b => !b.dropped && !b.web && (isStored(b) || (kindOf(b) === 'binary' ? !!keptBytes(b.fileRef) : !!kindOf(b)));
function fileEl(b) {
  const name = b.fileName, src = isPicture(b) ? (isStored(b) ? thumbOf(b.stored) : inlineSrc(b)) : '';
  if (src) {
    const btn = el('button', 'msg-pic'); btn.type = 'button'; btn.title = name; btn.setAttribute('aria-label', `Open ${name}`);
    const img = el('img'); img.src = src; img.alt = name; btn.appendChild(img);
    btn.addEventListener('click', () => openPicture(b, btn));
    return btn;
  }
  const picture = isPicture(b), can = picture || canSave(b);
  const ch = el(can ? 'button' : 'div', 'chip', `<span class="chip-ico">${picture ? I.image : I.doc}</span>`);
  const s = el('span'); s.textContent = name + (b.dropped ? ' (not saved)' : ''); ch.appendChild(s); ch.style.paddingRight = '12px';
  if (can) {
    const what = picture ? `Open ${name}` : `Download ${name}`;
    ch.type = 'button'; ch.title = what; ch.setAttribute('aria-label', what);
    if (!picture) ch.insertAdjacentHTML('beforeend', `<span class="chip-dl" aria-hidden="true">${I.down}</span>`);
    ch.addEventListener('click', () => (picture ? openPicture(b, ch) : download(b)));
  }
  return ch;
}
// The bytes of an attached file as it was, and the type it is saved with. A text is what its block holds, without the
// line that names the file; a stored one is kept on the server with that line (core/stored-rules.js blockFrom).
const mime = t => /^[\w.+-]+\/[\w.+-]+$/.test(t || '') ? t : 'application/octet-stream';
const typeIn = t => mime((/^<file [^>]*\btype="([^"]*)"/.exec(t || '') || [])[1]);
async function fileBytes(b) {
  const text = t => new TextEncoder().encode(fileBody(t)), TEXT = 'text/plain;charset=utf-8';
  if (isStored(b)) {
    const s = b.stored, bytes = await bytesOf(s);
    return s.kind === 'text' ? { bytes: text(new TextDecoder().decode(bytes)), type: TEXT } : { bytes, type: mime(s.media_type) };
  }
  const k = kindOf(b);
  if (k === 'image' || k === 'document') return { bytes: b64ToBytes(b.source.data), type: b.source.media_type };
  if (k === 'text') return { bytes: text(b.text), type: TEXT };
  return { bytes: keptBytes(b.fileRef), type: typeIn(b.text) };
}
// Saves an attached file through the download of the browser. One kept on the server is fetched first; the toast says so
// when that takes a moment, and why when it cannot be had.
async function download(b) {
  const name = saveName(b), slow = isStored(b) && !inMemory(b) ? setTimeout(() => toast(`Fetching ${b.fileName} from the Sleutel server…`), 600) : 0;
  try {
    const { bytes, type } = await fileBytes(b);
    if (!bytes) { toast(`This browser no longer has the contents of ${b.fileName}.`); return; }
    saveFile(name, new Blob([bytes], { type })); toast(`${name} downloaded`);
  } catch (e) { toast(isStored(b) ? whyNot(b, e) : `${b.fileName} could not be saved.`); }
  finally { clearTimeout(slow); }
}
// A picture whole, in the panel, with Download under it. One kept on the server shows its small picture first, while
// the whole one is fetched; the line under it says so, and why when it cannot be had.
let shown = 0;
function openPicture(b, opener) {
  const now = ++shown;
  openPanel(b.fileName, body => {
    const img = el('img', 'pn-pic'), note = el('p', 'pn-note'), row = el('div', 'pn-pic-row');
    img.alt = b.fileName; note.setAttribute('role', 'status');
    row.appendChild(pbtn('Download', () => download(b)));
    if (!isStored(b)) img.src = inlineSrc(b);
    else {
      if (thumbOf(b.stored)) img.src = thumbOf(b.stored); else img.hidden = true;
      if (!inMemory(b)) note.textContent = 'Fetching the picture from the Sleutel server…';
      materialize(b).then(x => { if (now !== shown || !img.isConnected) return; img.src = inlineSrc(x); img.hidden = false; note.textContent = ''; },
        e => { if (now === shown && note.isConnected) note.textContent = whyNot(b, e); });
    }
    body.append(img, note, row);
  }, opener);
}

/* ---- the row under a question ---- */
// The text of the row is what the person wrote (ui/message.js: the typed text and the texts they pasted, an empty line
// apart): a question that is only a pasted text can be copied too. Branch from here puts the typed text in the box of
// the new chat and the pasted texts back as the chips a paste makes (ui/thread.js branchChat).
export const copyMessage = ({ text }) => text && actButton({ icon: I.copy, title: 'Copy message', label: 'Copy message', run: b => copyText(text, b) });
export const editQuestion = ({ chat, i, box }) => actButton({ icon: I.pen, title: 'Edit and send again', label: 'Edit message',
  run: () => editMessage(chat, i, box) });
const pastedOf = m => (Array.isArray(m.content) ? m.content : []).filter(b => pastedText(b) !== null).map(b => ({ name: b.fileName, text: pastedText(b) }));
export const branchBefore = ({ chat, m, i }) => i > 0 && actButton({ icon: I.branch, label: 'Branch from here',
  title: 'Branch: new chat with everything before this message, ready to edit', run: () => branchChat(chat, i - 1, plainText(m), pastedOf(m)) });

/* ---- the row under a reply ---- */
// The reply as written (its Markdown) and as it is drawn (HTML, which a mail or a document pastes formatted): files/save.js
// copyRich, ui/markdown.js proseHtml. The text is read of the box as it is at the click.
export const copyReply = ({ text, box }) => text && actButton({ icon: I.copy, title: 'Copy reply', label: 'Copy reply', run: b => copyRich(text, proseHtml(box && box._prose), b) });
export const downloadFiles = ({ chat, text, files }) => text && files.length > 1 && actButton({ icon: I.down, text: `Download ${files.length} files`,
  title: 'Download all files in this reply as one zip', run: () => saveAll(files, `${slug(chat.title)}-files.zip`) });
// The reply as a file, in the formats it can be saved as; a sheet only when the reply has a table.
function replyFormats(chat, text) {
  const base = slug(chat.title), hasTable = /^\s*\|.*\|\s*$/m.test(text);
  return [
    { label: 'Word document', sub: '.docx', icon: I.doc, run: () => saveAs('docx', base, text, chat.title) },
    { label: 'PDF', sub: '.pdf', icon: I.doc, run: () => saveAs('pdf', base, text, chat.title) },
    { label: 'PowerPoint', sub: '.pptx, one slide per heading', icon: I.doc, run: () => saveAs('pptx', base, text, chat.title) },
    ...(hasTable ? [{ label: 'Excel workbook', sub: '.xlsx, the tables in this reply', icon: I.doc, run: () => saveAs('xlsx', base, text, chat.title, 'markdown') }] : []),
    { label: 'Web page', sub: '.html', icon: I.down, run: () => { saveFile(`${base}.html`, mdToPage(text, chat.title), 'text/html;charset=utf-8'); toast(`${base}.html downloaded`); } },
    { label: 'Markdown', sub: '.md, the reply exactly as written', icon: I.down, run: () => { saveFile(`${base}.md`, text + '\n', 'text/markdown;charset=utf-8'); toast(`${base}.md downloaded`); } },
  ];
}
// The button has an id of its own, the chat and the place of the reply in it: when the chat is drawn anew while its menu is
// open (a sync, another reply), the menu goes on at the button drawn in its place (ui/menu.js).
export const downloadReply = ({ chat, i, text }) => {
  if (!text) return null;
  const b = actButton({ icon: I.down, text: 'Download reply', popup: 'menu', run: b => openMenu(b, replyFormats(chat, text)) });
  b.id = `download-${chat.id}-${i}`;
  return b;
};
export const branchFrom = ({ chat, i, text }) => text
  && actButton({ icon: I.branch, title: 'Branch: continue from this reply in a new chat', label: 'Branch from here', run: () => branchChat(chat, i) });
// Retry writes the reply again from the start (chat/send.js retry), and the commands it asks for run again: no retry of
// Sleutel's own does that (a round is asked again only before its commands ran). Under a reply that ran a command, on
// any computer or paired device, the title and the name for a screen reader say so. A command ran when its step came
// back with what it printed, or was stopped while it ran (it may have run in part); one that was skipped, refused or
// never reached its computer did not, nor did a setup that failed before it.
// A step on the screen of a paired device that clicked, typed or pressed keys there did something too (design
// device-control 1.7): Retry asks the device for it again, under a standing grant without a question. One that only
// looked (a screenshot, a closer look, where the pointer is, a wait) changed nothing there.
const INPUT_ACTS = ['left_click', 'right_click', 'middle_click', 'double_click', 'triple_click', 'left_click_drag', 'mouse_move', 'scroll', 'type', 'key'];
const ranCommand = st => !!st && ((st.t === 'cmd' && ((typeof st.output === 'string' && !st.error) || !!st.stopped))
  || (st.t === 'screen' && INPUT_ACTS.includes(st.act) && ((!!st.done && !st.error && !st.skipped && !screenWorking(st)) || !!st.stopped)));
const RETRY_AGAIN = 'Retry: write this reply again from the start; its commands run again';
export const retryReply = ({ chat, m, isLast }) => isLast && actButton({ icon: I.retry, text: 'Retry', run: () => retry(chat),
  ...((m.steps || []).some(ranCommand) ? { title: RETRY_AGAIN, label: RETRY_AGAIN } : {}) });
// Edit reply (ideas-5), under the last reply of a chat: the person puts their own version of it in its place
// (ui/versions.js editReply), and the next message sends that one. None under a reply that is being written, nor while a
// reply is written in any chat (the box would stand in the way of it), nor under a reply without text, or in a chat that
// is still being fetched from the server. (main.js leaves it out under the reply to a step of a work plan: the plan reads
// that reply to settle the step.)
export const editReplyButton = ({ chat, m, i, isLast, box }) => isLast && !m.pending && !app.streaming && !chat._slim
  && !!answerOf(m).trim()
  && actButton({ icon: I.pen, title: 'Edit this reply: the next message sends your version', label: 'Edit reply', run: () => editReply(chat, i, box) });
// 'Edited by you' under a reply the person edited (chat/versions.js editedReply), before the note of what it took.
export function editedNote({ m }) {
  if (!Number.isFinite(m.edited)) return null;
  const n = el('span', 'edited-note'); n.textContent = 'Edited by you';
  return n;
}
// What core/providers.js knows of the service that wrote reply m; a reply that does not say which one is Anthropic's.
const serviceOf = m => PROVIDERS[m.provider || 'anthropic'] || {};
// Which model answered, and what it took. A model on the user's own computer is free, so its note is shown even when
// the reply has no count of tokens. A reply that agents discussed first (features/council.js) counts their requests
// too, also when its final answer failed, and stayed on this computer only when none of them asked a service elsewhere.
// A model reached through a service that offers the models of many makers (OpenRouter) says so: by its name alone it
// looks like the one of its maker. What the reply cost comes last, by the prices of Usage & costs (core/prices.js
// replyCost), when it is known: not for a model without a price, nor for what ran on this computer alone, nor for a reply
// of a scheduled task (the server counted that). An estimate says "about".
export function usageNote({ m }) {
  const onDevice = !!serviceOf(m).onDevice, a = m.agents && typeof m.agents === 'object' ? m.agents : null, asked = !!a && a.n > 0;
  if (!(m.usage || onDevice || asked)) return null;
  const u = el('span', 'usage'), via = serviceOf(m).catalog ? ' via ' + serviceOf(m).name : '';
  const name = modelName(m.provider || 'anthropic', m.model);
  const where = onDevice && !(a && a.away) ? 'on your computer, ' : '';
  const effort = m.effort ? (EFFORTS.find(e => e.id === m.effort) || {}).label.toLowerCase() + ' effort, ' : '';
  const used = m.usage ? `${(m.usage.in || 0).toLocaleString()} tokens in, ${(m.usage.out || 0).toLocaleString()} out` : onDevice ? 'free' : '';
  const agents = asked
    ? `${used ? '; ' : ''}agents: ${a.n} request${a.n === 1 ? '' : 's'}, ${(+a.in || 0).toLocaleString()} tokens in, ${(+a.out || 0).toLocaleString()} out` : '';
  const cost = replyCost(m, S.prices, S.models), price = cost == null ? '' : ' · ' + priceText(cost, roughCost(m, S.prices, S.models));
  u.textContent = `${name ? name + via + ', ' : ''}${where}${effort}${used}${agents}${price}`;
  return u;
}

/* ---- under a question and under a reply ---- */
export const versionSwitch = ({ chat, m, i }) => versionSwitchEl(chat, m, i);

/* ---- under the text of a reply ---- */
export function sourcesPart({ m }) {
  if (!(m.sources && m.sources.length)) return null;
  const sw = el('div', 'sources'); m.sources.slice(0, 12).forEach(src => { const a = el('a', 'source'); a.href = src.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = src.title && src.title !== src.url ? src.title : hostOf(src.url); a.title = src.url; sw.appendChild(a); });
  return sw;
}
const note = (cls, text) => { const n = el('div', cls); n.textContent = text; return n; };
// The step an error asks for, on a button next to it: the key of the service that answered, another model, the
// address of the local model, or the setting a message held by the privacy mask names. What the error is, is read from
// its text when the note is drawn, so a reply saved before gets the button as well. The text itself stays as it was. The
// model menu stands at the model button, where a model is chosen, and gives the focus back to this button when it closes.
const ERROR_STEPS = {
  key: { label: 'Check the key', run: m => openKeyFor(m.provider || 'anthropic') },
  model: { label: 'Choose a model', menu: true, run: (m, b) => openModelMenu({ returnTo: b }) },
  local: { label: 'Check the local model', run: () => openKeyFor('local') },
  // Over the site's monthly limit of Claude, a key of one's own goes on at once (its calls go straight to Anthropic).
  limit: { label: 'Add your own key', run: () => openKeyFor('anthropic') },
  // The mask held the message: the wait for the local model (Modes › Privacy mask), or the local model that reads
  // (Modes › Save tokens); a field that is not drawn gives way to its section (ui/settings-pages.js openSettingsAt). With
  // the mask turned off since, the wait is drawn but cannot be changed: the switch of the mask has the focus.
  maskWait: { label: 'Change the wait', run: () => openSettingsAt(S.mask && S.mask.on ? 'maskWait' : 'maskOn') },
  maskModel: { label: 'Choose the local model', run: () => openSettingsAt('saveRouter') },
  // Signed out of this site: the page loads again with this chat open (?chat=, ui/install.js), which signs in anew (a
  // sign-in page sends the browser back to the address it was asked for) and shows the chat with its Retry and its draft,
  // as on any reload. It opens nothing (plain). A private chat is kept nowhere and ends with the page: there Reload asks
  // first, so it says it opens a dialog, and the note says how to go on without it (PRIVATE_SIGNED_OUT).
  reload: { label: 'Reload', plain: chat => !chat.private, run: async (m, b, chat) => {
    if (chat.private) {
      if (await confirmDialog('Reload the page?', 'This private chat is kept nowhere: it ends when the page loads again. To go on with it, open this site in another tab to sign in again, then choose Retry here.', 'Reload', { danger: true })) location.reload();
      return;
    }
    const to = new URL(location.href); to.searchParams.set('chat', chat.id); location.assign(to.href);
  } },
};
// What the note of a sign-in to this site that ran out says in a private chat, in place of the reload: signing in from
// another tab keeps the chat, and Retry then sends the question again. The reply keeps the words explain() wrote.
const PRIVATE_SIGNED_OUT = 'You are signed out of this site. Open this site in another tab to sign in again, then choose Retry. Reloading this page ends this private chat.';
// Retry stands under the last reply only (retryReply): under an earlier one the note leaves out the advice to choose it
// (chat/api.js withoutRetry), as the note of an agent that could not answer does (features/council.js). What is saved
// stays as it was.
export function errorNote({ chat, m, i, isLast }) {
  if (!m.error) return null;
  const kind = errorKindOf(m.error), said = kind === 'reload' && chat.private ? PRIVATE_SIGNED_OUT : m.error;
  const text = note('msg-error', isLast ? said : withoutRetry(said)), step = ERROR_STEPS[kind];
  if (!step) return text;
  const box = el('div', 'msg-error-box'), b = el('button', 'btn btn-small'); b.type = 'button';
  const plain = typeof step.plain === 'function' ? step.plain(chat) : step.plain;
  b.textContent = step.label; b.addEventListener('click', () => step.run(m, b, chat));
  // A button that opens a menu says so, and whether its menu is open (ui/modelmenu.js keeps that up to date). A dialog
  // that a line of its menu opens gives the focus back to it, or to the model button when the conversation was drawn
  // anew while the dialog was open (data-home, ui/dialog.js).
  if (step.menu) { b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false'); b.dataset.home = 'modelBtn'; }
  // A button that opens Settings says so too. Settings draws the conversation anew while it is open (after a sync), so
  // the button has an id of its own, the chat and the place of the reply in it, which the button drawn in its place has
  // as well: the focus comes back to it when Settings closes (ui/dialog.js), as to Download reply.
  else if (!plain) { b.setAttribute('aria-haspopup', 'dialog'); b.id = `error-step-${chat.id}-${i}`; }
  box.append(text, b);
  return box;
}
export const stoppedNote = ({ m }) => m.stopped && note('msg-note', 'You stopped this reply.');
// A reply that reached its length limit. Where Sleutel has a setting for that limit, the note says which. A reply that
// was still being written when the page was closed or loaded again (chat/send.js keeps it as it went) says so too, and
// names Retry only where there is one: under the last reply (retryReply), not under one with a question after it, and
// Continue where that stands as well (continuePart). A reply that the service paused again after Sleutel had asked it
// to go on as often as it does (chat/send.js, PATIENCE.pauses) says so.
export function cutOffNote({ chat, m, i, isLast }) {
  if (m.unfinished && !m.pending) return note('msg-note', 'This reply was interrupted before it ended.' + (isLast ? (canContinue(chat, i) ? ' Choose Continue or Retry.' : ' Choose Retry.') : ''));
  if (m.stopReason === 'pause_turn') return note('msg-note', 'The service paused this reply again after Sleutel had asked it to go on 6 times.');
  if (m.stopReason !== 'max_tokens') return null;
  const setting = serviceOf(m).lengthSetting;
  return note('msg-note', setting ? `This reply reached the length limit and was cut off. Raise “${setting}” in Settings to allow more.`
    : 'This reply reached the model’s length limit and was cut off.');
}
export const refusalNote = ({ m }) => m.stopReason === 'refusal' && note('msg-note', 'The model declined to continue this reply.');
// Continue, under the last reply when it was cut off with words to go on from (chat/cutoff.js canContinue): the model is
// asked to go on where it stopped, in a question of its own (chat/send.js continueReply). The button has an id of its
// own, the chat and the place of the reply, as Download reply has. The reply is drawn anew once the question is sent and
// the button goes with it: the focus goes to the message box on a computer, and nowhere on a phone (its keyboard stays
// down), as after Send.
export function continuePart({ chat, i, isLast }) {
  if (!isLast || !canContinue(chat, i)) return null;
  const box = el('div', 'msg-cont'), b = el('button', 'btn btn-small');
  b.type = 'button'; b.textContent = 'Continue'; b.title = 'Ask the model to go on where this reply stopped'; b.id = `continue-${chat.id}-${i}`;
  b.addEventListener('click', () => {
    const busy = !!app.streaming;
    continueReply(chat);
    if (!busy && app.streaming && !isSmall()) $('input').focus();
  });
  box.appendChild(b);
  return box;
}
// The question that Continue sent shows the words that went to the model, set apart as the question of a step of a
// work plan is (main.js hands this to ui/message.js with the plan's).
export const continueClass = m => m.cont && 'is-step';
