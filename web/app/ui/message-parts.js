// What a message has without any feature: the buttons under it (copy, edit, branch, download, retry), the switch
// between its versions, the count of tokens, and the sources and notes under a reply. main.js puts them in the lists
// of ui/message.js, between what the features add. Each is a function of the message that gives an element or
// nothing, as that module describes.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { EFFORTS, PROVIDERS } from '../core/providers.js';
import { toast } from './toast.js';
import { openMenu } from './menu.js';
import { hostOf } from './steps.js';
import { modelName } from '../chat/models.js';
import { errorKindOf } from '../chat/api.js';
import { retry } from '../chat/send.js';
import { copyText, mdToPage, saveAll, saveAs, saveFile, slug } from '../files/save.js';
import { actButton } from './message.js';
import { branchChat } from './thread.js';
import { editMessage, versionSwitchEl } from './versions.js';
import { openModelMenu } from './modelmenu.js';
import { openKeyFor } from './settings.js';

/* ---- the row under a question ---- */
export const copyMessage = ({ text }) => text && actButton({ icon: I.copy, title: 'Copy message', label: 'Copy message', run: b => copyText(text, b) });
export const editQuestion = ({ chat, i, box }) => actButton({ icon: I.pen, title: 'Edit and send again', label: 'Edit message',
  run: () => editMessage(chat, i, box) });
export const branchBefore = ({ chat, i, text }) => i > 0 && actButton({ icon: I.branch, label: 'Branch from here',
  title: 'Branch: new chat with everything before this message, ready to edit', run: () => branchChat(chat, i - 1, text) });

/* ---- the row under a reply ---- */
export const copyReply = ({ text }) => text && actButton({ icon: I.copy, title: 'Copy reply', label: 'Copy reply', run: b => copyText(text, b) });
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
export const retryReply = ({ chat, isLast }) => isLast && actButton({ icon: I.retry, text: 'Retry', run: () => retry(chat) });
// What core/providers.js knows of the service that wrote reply m; a reply that does not say which one is Anthropic's.
const serviceOf = m => PROVIDERS[m.provider || 'anthropic'] || {};
// Which model answered, and what it took. A model on the user's own computer is free, so its note is shown even when
// the reply has no count of tokens. A reply that agents discussed first (features/council.js) counts their requests
// too, also when its final answer failed, and stayed on this computer only when none of them asked a service elsewhere.
// A model reached through a service that offers the models of many makers (OpenRouter) says so: by its name alone it
// looks like the one of its maker.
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
  u.textContent = `${name ? name + via + ', ' : ''}${where}${effort}${used}${agents}`;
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
// The step an error asks for, on a button next to it: the key of the service that answered, another model, or the
// address of the local model. What the error is, is read from its text when the note is drawn, so a reply saved
// before gets the button as well. The text itself stays as it was. The model menu stands at the model button, where a
// model is chosen, and gives the focus back to this button when it closes.
const ERROR_STEPS = {
  key: { label: 'Check the key', run: m => openKeyFor(m.provider || 'anthropic') },
  model: { label: 'Choose a model', menu: true, run: (m, b) => openModelMenu({ returnTo: b }) },
  local: { label: 'Check the local model', run: () => openKeyFor('local') },
};
// Retry stands under the last reply only (retryReply): under an earlier one the note leaves out the advice to choose it,
// as the note of an agent that could not answer does (features/council.js). What is saved stays as it was.
const withoutRetry = t => t.replace(/\s*(?:Wait a moment, then c|C)hoose Retry[^.]*\./g, '').replace(/,? then choose Retry/g, '').trim();
export function errorNote({ chat, m, i, isLast }) {
  if (!m.error) return null;
  const text = note('msg-error', isLast ? m.error : withoutRetry(m.error)), step = ERROR_STEPS[errorKindOf(m.error)];
  if (!step) return text;
  const box = el('div', 'msg-error-box'), b = el('button', 'btn btn-small'); b.type = 'button';
  b.textContent = step.label; b.addEventListener('click', () => step.run(m, b));
  // A button that opens a menu says so, and whether its menu is open (ui/modelmenu.js keeps that up to date). A dialog
  // that a line of its menu opens gives the focus back to it, or to the model button when the conversation was drawn
  // anew while the dialog was open (data-home, ui/dialog.js).
  if (step.menu) { b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false'); b.dataset.home = 'modelBtn'; }
  // A button that opens Settings says so too. Settings draws the conversation anew while it is open (after a sync), so
  // the button has an id of its own, the chat and the place of the reply in it, which the button drawn in its place has
  // as well: the focus comes back to it when Settings closes (ui/dialog.js), as to Download reply.
  else { b.setAttribute('aria-haspopup', 'dialog'); b.id = `error-step-${chat.id}-${i}`; }
  box.append(text, b);
  return box;
}
export const stoppedNote = ({ m }) => m.stopped && note('msg-note', 'You stopped this reply.');
// A reply that reached its length limit. Where Sleutel has a setting for that limit, the note says which. A reply that
// was still being written when the page was closed or loaded again (chat/send.js keeps it as it went) says so too, and
// names Retry only where there is one: under the last reply (retryReply), not under one with a question after it.
export function cutOffNote({ m, isLast }) {
  if (m.unfinished && !m.pending) return note('msg-note', 'This reply was interrupted before it ended.' + (isLast ? ' Choose Retry.' : ''));
  if (m.stopReason !== 'max_tokens') return null;
  const setting = serviceOf(m).lengthSetting;
  return note('msg-note', setting ? `This reply reached the length limit and was cut off. Raise “${setting}” in Settings to allow more.`
    : 'This reply reached the model’s length limit and was cut off.');
}
export const refusalNote = ({ m }) => m.stopReason === 'refusal' && note('msg-note', 'The model declined to continue this reply.');
