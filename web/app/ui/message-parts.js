// What a message has without any feature: the buttons under it (copy, edit, branch, download, retry), the switch
// between its versions, the count of tokens, and the sources and notes under a reply. main.js puts them in the lists
// of ui/message.js, between what the features add. Each is a function of the message, as that module describes.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { EFFORTS } from '../core/providers.js';
import { ready, S } from '../core/settings.js';
import { toast } from './toast.js';
import { openMenu } from './menu.js';
import { hostOf } from './steps.js';
import { modelName } from '../chat/models.js';
import { retry } from '../chat/send.js';
import { copyText, mdToPage, saveAll, saveAs, saveFile, slug } from '../files/save.js';
import { branchChat } from './thread.js';
import { editMessage, versionSwitchEl } from './versions.js';

/* ---- the row under a question ---- */
export const copyMessage = ({ text }) => text && { icon: I.copy, title: 'Copy message', label: 'Copy message', run: b => copyText(text, b) };
export const editQuestion = ({ chat, m, i, box }) => !m.planStep
  && { icon: I.pen, title: 'Edit and send again', label: 'Edit message', run: () => editMessage(chat, i, box) };
export const branchBefore = ({ chat, i, text }) => i > 0
  && { icon: I.branch, title: 'Branch: new chat with everything before this message, ready to edit', label: 'Branch from here', run: () => branchChat(chat, i - 1, text) };

/* ---- the row under a reply ---- */
export const copyReply = ({ text }) => text && { icon: I.copy, title: 'Copy reply', label: 'Copy reply', run: b => copyText(text, b) };
export const downloadFiles = ({ chat, text, files }) => text && files.length > 1
  && { icon: I.down, text: `Download ${files.length} files`, title: 'Download all files in this reply as one zip', run: () => saveAll(files, `${slug(chat.title)}-files.zip`) };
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
export const downloadReply = ({ chat, text }) => text && { icon: I.down, text: 'Download reply', popup: 'menu', run: b => openMenu(b, replyFormats(chat, text)) };
export const branchFrom = ({ chat, i, text }) => text
  && { icon: I.branch, title: 'Branch: continue from this reply in a new chat', label: 'Branch from here', run: () => branchChat(chat, i) };
export const retryReply = ({ chat, isLast }) => isLast && { icon: I.retry, text: 'Retry', run: () => retry(chat) };
// The local model answered because the router chose it: the same question can still go to the cloud model.
export const askCloud = ({ chat, m, isLast }) => isLast && m.routed === 'local' && S.provider !== 'local' && ready(S.provider)
  && { icon: I.up.replace('width="18" height="18"', 'width="15" height="15"'), text: `Ask ${modelName(S.provider, S.model)} instead`,
    title: 'Not good enough? Send this question to the cloud model', run: () => retry(chat, { forceFrontier: true }) };
// Which model answered, and what it took.
export function usageNote({ m }) {
  if (!(m.usage || m.provider === 'local')) return null;
  const u = el('span', 'usage'); const name = modelName(m.provider || 'anthropic', m.model);
  u.textContent = `${name ? name + ', ' : ''}${m.provider === 'local' ? 'on your computer, ' : ''}${m.effort ? (EFFORTS.find(e => e.id === m.effort) || {}).label.toLowerCase() + ' effort, ' : ''}${m.usage ? `${(m.usage.in || 0).toLocaleString()} tokens in, ${(m.usage.out || 0).toLocaleString()} out` : 'free'}`;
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
export const errorNote = ({ m }) => m.error && note('msg-error', m.error);
export const stoppedNote = ({ m }) => m.stopped && note('msg-note', 'You stopped this reply.');
export const cutOffNote = ({ m }) => m.stopReason === 'max_tokens' && note('msg-note', (m.provider || 'anthropic') === 'anthropic'
  ? 'This reply reached the length limit and was cut off. Raise “Longest Claude reply” in Settings to allow more.' : 'This reply reached the model’s length limit and was cut off.');
export const refusalNote = ({ m }) => m.stopReason === 'refusal' && note('msg-note', 'The model declined to continue this reply.');
