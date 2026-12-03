// The conversation: its messages and what can be done with a message.
import { I } from '../core/icons.js';
import { $, el, uid } from '../core/dom.js';
import { EFFORTS } from '../core/providers.js';
import { app } from '../core/app.js';
import { ready, S } from '../core/settings.js';
import { answerOf, current, plainText, projectById } from '../core/chats.js';
import { saveChats } from '../core/save.js';
import { toast } from './toast.js';
import { openMenu } from './menu.js';
import { hostOf, stepsEl } from './steps.js';
import { modelName } from '../chat/models.js';
import { retry } from '../chat/send.js';
import { editMessage, stripV, verSwitch } from '../chat/versions.js';
import { copyText, mdToPage, saveAll, saveAs, saveFile, slug } from '../files/save.js';
import { renderProse } from './markdown.js';
import { openChat } from './navigation.js';
import { autosize } from './composer.js';
import { unmaskText } from '../features/mask.js';
import { speak, speaking } from '../features/voice.js';
import { editPrompt } from '../features/prompts.js';
import { openCanvas } from '../features/canvas.js';
import { compareEl } from '../features/compare.js';
import { sandboxFilesEl } from '../sandbox/tool.js';

export function paintTop() { const c = current(), pr = c && projectById(c.projectId); $('topTitle').textContent = c ? (pr ? pr.name + ' / ' : '') + c.title : ''; document.title = c ? `${c.title} – Sleutel` : 'Sleutel'; }
export function renderThread() {
  const c = current(), main = $('main'), th = $('thread');
  main.classList.toggle('is-home', !c || !c.messages.length);
  th.textContent = '';
  if (c) c.messages.forEach((m, i) => th.appendChild(messageEl(c, m, i)));
  paintTop();
}
function messageEl(chat, m, i) {
  const isLast = i === chat.messages.length - 1;
  if (m.role === 'user') {
    const box = el('div', 'msg msg-user' + (m.planStep ? ' is-step' : ''));
    const files = m.content.filter(b => b.fileName);
    if (files.length) {
      const fw = el('div', 'msg-files');
      files.forEach(b => {
        if (b.type === 'image') { const img = el('img'); img.src = `data:${b.source.media_type};base64,${b.source.data}`; img.alt = b.fileName; fw.appendChild(img); }
        else { const ch = el('div', 'chip', `<span class="chip-ico">${I.doc}</span>`); const s = el('span'); s.textContent = b.fileName + (b.dropped ? ' (not saved)' : ''); ch.appendChild(s); ch.style.paddingRight = '12px'; fw.appendChild(ch); }
      });
      box.appendChild(fw);
    }
    const text = plainText(m);
    if (text) { const b = el('div', 'bubble'); b.textContent = text; box.appendChild(b); }
    const acts = el('div', 'msg-actions');
    if (text) { const cp = el('button', 'act', I.copy); cp.title = 'Copy message'; cp.setAttribute('aria-label', 'Copy message'); cp.addEventListener('click', () => copyText(text, cp)); acts.appendChild(cp); }
    if (!m.planStep) { const ed = el('button', 'act', I.pen); ed.title = 'Edit and send again'; ed.setAttribute('aria-label', 'Edit message'); ed.addEventListener('click', () => editMessage(chat, i, box)); acts.appendChild(ed); }
    if (text) { const sv = el('button', 'act', I.slashIco); sv.title = 'Save as a / prompt'; sv.setAttribute('aria-label', 'Save as prompt'); sv.addEventListener('click', () => promptFromText(text)); acts.appendChild(sv); }
    if (i > 0) { const br = el('button', 'act', I.branch); br.title = 'Branch: new chat with everything before this message, ready to edit'; br.setAttribute('aria-label', 'Branch from here'); br.addEventListener('click', () => branchChat(chat, i - 1, text)); acts.appendChild(br); }
    verSwitch(chat, m, i, acts);
    box.appendChild(acts);
    return box;
  }
  const box = el('div', 'msg msg-assistant');
  const text = answerOf(m);
  const stp = stepsEl(m, !!m.pending); box.appendChild(stp); box._steps = stp;
  const prose = el('div', 'prose'); box.appendChild(prose);
  let files = [];
  if (m.pending && !text) prose.innerHTML = `<div class="waiting">${I.key(22, 1.8)}<span class="sr">Waiting for a reply</span></div>`;
  else { app.proseCtx = { chat, m }; try { files = renderProse(prose, text, !m.pending); } finally { app.proseCtx = null; } }
  box._prose = prose;
  if (m.pending) return box;
  if (m.sources && m.sources.length) {
    const sw = el('div', 'sources'); m.sources.slice(0, 12).forEach(src => { const a = el('a', 'source'); a.href = src.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = src.title && src.title !== src.url ? src.title : hostOf(src.url); a.title = src.url; sw.appendChild(a); });
    box.appendChild(sw);
  }
  if (m.error) { const e = el('div', 'msg-error'); e.textContent = m.error; box.appendChild(e); }
  if (m.stopped) { const n = el('div', 'msg-note'); n.textContent = 'You stopped this reply.'; box.appendChild(n); }
  if (m.stopReason === 'max_tokens') { const n = el('div', 'msg-note'); n.textContent = (m.provider || 'anthropic') === 'anthropic' ? 'This reply reached the length limit and was cut off. Raise “Longest Claude reply” in Settings to allow more.' : 'This reply reached the model’s length limit and was cut off.'; box.appendChild(n); }
  if (m.sandboxFiles && m.sandboxFiles.length) box.appendChild(sandboxFilesEl(chat, m));
  if (m.compare && m.compare.length) box.appendChild(compareEl(chat, m));
  if (m.stopReason === 'refusal') { const n = el('div', 'msg-note'); n.textContent = 'The model declined to continue this reply.'; box.appendChild(n); }
  const acts = el('div', 'msg-actions');
  verSwitch(chat, m, i, acts);
  if (text) { const cp = el('button', 'act', I.copy); cp.title = 'Copy reply'; cp.setAttribute('aria-label', 'Copy reply'); cp.addEventListener('click', () => copyText(text, cp)); acts.appendChild(cp); }
  if (text) { const sp = el('button', 'act' + (speaking === m ? ' is-on' : ''), I.speaker); sp.title = speaking === m ? 'Stop reading' : 'Read aloud'; sp.setAttribute('aria-label', sp.title); sp.addEventListener('click', () => speak(m)); acts.appendChild(sp); }
  if (text) { const cvb = el('button', 'act', I.canvasIco); cvb.title = 'Open in canvas'; cvb.setAttribute('aria-label', 'Open in canvas'); cvb.addEventListener('click', () => openCanvas(chat, { title: chat.title, kind: 'doc', text: unmaskText(chat, text) })); acts.appendChild(cvb); }
  if (text) {
    if (files.length > 1) {
      const all = el('button', 'act', I.down + `<span>Download ${files.length} files</span>`); all.title = 'Download all files in this reply as one zip';
      all.addEventListener('click', () => saveAll(files, `${slug(chat.title)}-files.zip`)); acts.appendChild(all);
    }
    const dl = el('button', 'act', I.down + '<span>Download reply</span>'); dl.setAttribute('aria-haspopup', 'menu');
    dl.addEventListener('click', () => {
      const base = slug(chat.title), hasTable = /^\s*\|.*\|\s*$/m.test(text);
      openMenu(dl, [
        { label: 'Word document', sub: '.docx', icon: I.doc, run: () => saveAs('docx', base, text, chat.title) },
        { label: 'PDF', sub: '.pdf', icon: I.doc, run: () => saveAs('pdf', base, text, chat.title) },
        { label: 'PowerPoint', sub: '.pptx, one slide per heading', icon: I.doc, run: () => saveAs('pptx', base, text, chat.title) },
        ...(hasTable ? [{ label: 'Excel workbook', sub: '.xlsx, the tables in this reply', icon: I.doc, run: () => saveAs('xlsx', base, text, chat.title, 'markdown') }] : []),
        { label: 'Web page', sub: '.html', icon: I.down, run: () => { saveFile(`${base}.html`, mdToPage(text, chat.title), 'text/html;charset=utf-8'); toast(`${base}.html downloaded`); } },
        { label: 'Markdown', sub: '.md, the reply exactly as written', icon: I.down, run: () => { saveFile(`${base}.md`, text + '\n', 'text/markdown;charset=utf-8'); toast(`${base}.md downloaded`); } },
      ]);
    });
    acts.appendChild(dl);
  }
  if (text) { const br = el('button', 'act', I.branch); br.title = 'Branch: continue from this reply in a new chat'; br.setAttribute('aria-label', 'Branch from here'); br.addEventListener('click', () => branchChat(chat, i)); acts.appendChild(br); }
  if (isLast) { const rt = el('button', 'act', I.retry + '<span>Retry</span>'); rt.addEventListener('click', () => retry(chat)); acts.appendChild(rt); }
  if (isLast && m.routed === 'local' && S.provider !== 'local' && ready(S.provider)) {
    const up = el('button', 'act', I.up.replace('width="18" height="18"', 'width="15" height="15"') + `<span>Ask ${modelName(S.provider, S.model)} instead</span>`); up.title = 'Not good enough? Send this question to the cloud model';
    up.addEventListener('click', () => retry(chat, { forceFrontier: true })); acts.appendChild(up);
  }
  if (m.usage || m.provider === 'local') { const u = el('span', 'usage'); const name = modelName(m.provider || 'anthropic', m.model); u.textContent = `${name ? name + ', ' : ''}${m.provider === 'local' ? 'on your computer, ' : ''}${m.effort ? (EFFORTS.find(e => e.id === m.effort) || {}).label.toLowerCase() + ' effort, ' : ''}${m.usage ? `${(m.usage.in || 0).toLocaleString()} tokens in, ${(m.usage.out || 0).toLocaleString()} out` : 'free'}`; acts.appendChild(u); }
  box.appendChild(acts);
  return box;
}
export const nearBottom = () => { const s = $('scroll'); return s.scrollHeight - s.scrollTop - s.clientHeight < 90; };
export const toBottom = () => { const s = $('scroll'); s.scrollTop = s.scrollHeight; paintJump(); };
// Floating "jump to latest" button: shown when you have scrolled up in a chat.
export function paintJump() {
  const c = current(), b = $('jumpDown'); if (!b) return;
  b.hidden = !c || !c.messages.length || nearBottom();
  if (!b.hidden) { const cw = document.querySelector('.composer-wrap'); b.style.setProperty('--jump-bottom', ((cw ? cw.offsetHeight : 130) + 14) + 'px'); }
}
/* ---- branch a chat: a new chat with the messages up to and including index i ---- */
export function branchChat(chat, i, draft) {
  if (app.streaming && app.streaming.chatId === chat.id) { toast('Wait until the reply is finished'); return; }
  const msgs = chat.messages.slice(0, i + 1).filter(m => !m.pending).map(m => { const c = JSON.parse(JSON.stringify(stripV(m))); delete c.compare; return c; });
  const nc = { id: uid(), title: ('Branch of ' + String(chat.title || 'chat').replace(/^(Branch of )+/, '')).slice(0, 60), pinned: false, createdAt: Date.now(), updatedAt: Date.now(), messages: msgs, branchOf: chat.id };
  ['projectId', 'private', 'labels'].forEach(k => { if (chat[k] != null) nc[k] = JSON.parse(JSON.stringify(chat[k])); });
  if (chat.maskMap) nc.maskMap = { ...chat.maskMap };
  app.chats.push(nc); saveChats(); openChat(nc.id);
  if (draft) { const inp = $('input'); inp.value = draft; autosize(); inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  toast(draft ? 'Branched. Edit your message and send it' : 'Branched into a new chat');
}
// The / command that branches the open chat after its last message.
export const branchCommand = { name: 'branch', note: 'copy this chat into a new one and continue there', run: ({ chat }) => { if (chat && chat.messages.length) branchChat(chat, chat.messages.length - 1); else toast('Start a chat first'); } };
/* ---- turn a message you wrote into a / prompt ---- */
function promptFromText(text) {
  const name = (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || ['prompt']).slice(0, 2).join('-').slice(0, 24);
  editPrompt(null, { name, text });
}
