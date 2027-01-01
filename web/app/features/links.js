// Reading links: a page the user points at is fetched by the server and given to the model.
import { I } from '../core/icons.js';
import { S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { ACCT } from '../core/storage.js';
import { plainText } from '../core/chats.js';
import { saveChats, saveSettings } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { hostOf } from '../ui/steps.js';
import { openPlusMenu } from '../ui/plusmenu.js';

// The reason of the step for a sign-in to this site that ran out: a reload would end the reply, so the person signs in
// from another tab (core/server.js SIGNED_OUT_ELSEWHERE, in the lower case of a reason).
const SIGNED_OUT_WHY = 'you are signed out of this site; open this site in another tab to sign in again';
const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+[^\s<>"'`.,;:!?)\]]/gi;
export function htmlToText(html) {
  const d = new DOMParser().parseFromString(html, 'text/html');
  const meta = n => { const m = d.querySelector(`meta[property="${n}"],meta[name="${n}"]`); return m ? (m.getAttribute('content') || '').trim() : ''; };
  const title = meta('og:title') || (d.title || '').trim(), desc = meta('og:description') || meta('description');
  // The controls of a form go, the form stays: some sites (ASP.NET WebForms) put the whole page in one.
  d.querySelectorAll('script,style,noscript,svg,iframe,template,input,textarea,button,select,nav,footer,aside,[aria-hidden="true"],[hidden],.cookie,#cookie,.advert,.ads').forEach(e => e.remove());
  const BLOCK = /^(P|DIV|SECTION|ARTICLE|MAIN|HEADER|BR|TR|UL|OL|TABLE|BLOCKQUOTE|PRE|FIGURE|FIGCAPTION|DL|DT|DD|HR)$/;
  const conv = root => { const out = []; const walk = n => { for (const c of n.childNodes) {
    if (c.nodeType === 3) { out.push(c.textContent); continue; } if (c.nodeType !== 1) continue;
    const t = c.tagName;
    if (/^H[1-6]$/.test(t)) out.push('\n\n' + '#'.repeat(+t[1]) + ' '); else if (t === 'LI') out.push('\n- '); else if (t === 'TD' || t === 'TH') out.push(' | '); else if (BLOCK.test(t)) out.push('\n');
    if (t === 'IMG') { const a = c.getAttribute('alt'); if (a) out.push(` [image: ${a}] `); }
    walk(c);
    if (/^H[1-6]$/.test(t) || BLOCK.test(t)) out.push('\n');
  } }; walk(root); return out.join('').replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim(); };
  const main = d.querySelector('article') || d.querySelector('main') || d.querySelector('[role=main]');
  let text = main ? conv(main) : '';
  if (text.length < 400 && d.body) text = conv(d.body);
  return { title, text: (desc && !text.includes(desc.slice(0, 40)) ? desc + '\n\n' : '') + text };
}
// The page is read by the Sleutel server (/api/fetch). Only a page without one (opened as a file, or without an account
// in this browser and in sync with none) reads a site straight from the browser, where the site allows that. A page of
// an account (core/storage.js ACCT: this browser signed in to its server before) has that server also while it is not in
// sync, as when the start check of /api/me failed (the server not reached, a page of nginx, a sign-in that ran out;
// core/sync.js init tries again). With a server, a failure of the server says why (the reason of the step, 'Could not
// read <host>: <reason>', in the words of core/server.js serverWords), and the linked site gets no request from the
// browser, which would tell it who reads it and fail anyway. A sign-in to this
// site that ran out, read as core/server.js api() reads it (a redirect to the sign-in page of Cloudflare Access, which
// comes back unfollowed, or the API's 401 with no type of error), is said so also where the page did not get in sync.
const shown = why => Object.assign(new Error(why), { shown: true });
async function getPage(u, signal) {
  let j = null;
  if (/^https?:$/.test(location.protocol)) {
    const server = SYNC.on() || !!ACCT;
    try {
      const r = await fetch('/api/fetch', { method: 'POST', credentials: 'same-origin', redirect: 'manual', signal, headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify({ url: u }) });
      const json = (r.headers.get('content-type') || '').includes('application/json');
      if (json) { try { j = await r.json(); } catch { j = null; } }
      if (r.type === 'opaqueredirect' || (r.status === 401 && !(j && j.error && typeof j.error === 'object' && j.error.type))) throw shown(SIGNED_OUT_WHY);
      if (j && !r.ok) throw shown(typeof j.error === 'string' && j.error ? j.error : `HTTP ${r.status}`);
      if (!j && server) throw shown(r.status >= 400 ? `the Sleutel server did not answer properly (error ${r.status}); send the message again in a moment` : 'the Sleutel server did not answer properly; send the message again in a moment');
    } catch (e) {
      if (e.shown || e.name === 'AbortError') throw e;
      if (server) throw shown(typeof navigator !== 'undefined' && navigator.onLine === false ? 'this device is offline' : 'the Sleutel server could not be reached');
    }
  }
  if (!j) {   // no Sleutel server: only pages that allow it can be read straight from the browser
    try { const r = await fetch(u, { signal, credentials: 'omit' }); const type = (r.headers.get('content-type') || '').split(';')[0];
      j = /pdf/i.test(type) ? { url: r.url || u, status: r.status, type, base64: await new Promise(res => { r.blob().then(b => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.readAsDataURL(b); }); }) } : { url: r.url || u, status: r.status, type, text: await r.text() };
    } catch (e) { if (e.name === 'AbortError') throw e; throw new Error('this site does not let a browser read it directly; open Sleutel through its own address so the server can read it'); }
  }
  if (j.status >= 400) throw new Error(`the site answered with error ${j.status}`);
  // A file cut at the size limit is no file a reader can open: the server refuses one (413, with its own words), and one
  // that an older server sent cut is not read here either.
  if (j.base64 && j.cut) throw new Error('the file is larger than 8 MB, so it was not read');
  if (j.base64 && /pdf/i.test(j.type)) return { url: j.url, pdf: j.base64 };
  if (j.base64) throw new Error(`it is a ${j.type || 'binary'} file, not a page`);
  if (/html|xml/i.test(j.type) || /^\s*</.test(j.text || '')) { const h = htmlToText(j.text || ''); return { url: j.url, title: h.title, text: h.text, cut: j.cut }; }
  return { url: j.url, title: '', text: j.text || '', cut: j.cut };
}
// The switch in the + menu. Links are read unless it was switched off. The menu is drawn again and stays open.
export const readLinksEntry = () => ({ label: 'Read links', sub: 'Pages you paste a link to are read for the model', icon: I.link, on: S.readLinks !== false,
  run: () => { S.readLinks = S.readLinks === false; saveSettings(); toast(S.readLinks ? 'Links are read' : 'Links are not read'); openPlusMenu(); } });
// The text of a message outside its fenced code blocks: a line that starts with ``` or ~~~ opens one, and a line of at
// least as many of the same marks and nothing else closes it; one that is not closed runs to the end of the text. The
// fence may stand after any indent, quote marks (>) and list markers (-, *, +, 1.), as a block under a list item or in a
// quote does: taking more lines for code only leaves more links unread. A line of backticks with a backtick after them
// is inline code, not a fence. FENCE_LINE reads each line in one pass: every token before the fence has one reading.
const FENCE_LINE = /^(?:[ \t>]|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t]))*(`{3,}|~{3,})(.*)$/;
function outsideFences(text) {
  const out = [];
  let fence = '';
  for (const line of text.split('\n')) {
    const m = FENCE_LINE.exec(line);
    if (fence) { if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !m[2].trim()) fence = ''; continue; }
    if (m && !(m[1][0] === '`' && m[2].includes('`'))) { fence = m[1]; continue; }
    out.push(line);
  }
  return out.join('\n');
}
// The links of the last question, of what the person wrote outside code blocks: a link in a block is code (the output
// and the error of a run that Send the result to Sleutel puts in one, a command), not a page to read. One in inline code
// is read.
export async function readLinks(chat, history, step, queue, signal) {
  if (S.readLinks === false) return;
  const last = history[history.length - 1]; if (!last || last.role !== 'user') return;
  // Only links with a real host name: "https://$HOST/x" in a command that was pasted is not a page to read.
  const named = u => { const h = hostOf(u); return /^\[[0-9a-f:.]+\]$/i.test(h) || (/^[a-z0-9._-]+$/i.test(h) && h.includes('.')); };
  const typed = (last.content || []).map(b => outsideFences(plainText({ content: [b] }))).join('\n');
  const urls = [...new Set(typed.match(URL_RE) || [])].filter(u => named(u) && !last.content.some(b => b.fileName === u)).slice(0, 4);
  let added = 0;
  for (const u of urls) {
    const st = step({ t: 'route', label: `Reading ${hostOf(u) || u}`, reason: '' });
    try {
      const p = await getPage(u, signal);
      if (p.pdf) last.content.splice(added++, 0, { type: 'document', fileName: u, web: true, source: { type: 'base64', media_type: 'application/pdf', data: p.pdf } });
      else {
        const text = p.text.slice(0, 80000);
        if (!text.trim()) throw new Error('no readable text on the page (it may need JavaScript or a login)');
        last.content.splice(added++, 0, { type: 'text', fileName: u, web: true, text: `<web_page url="${p.url}"${p.title ? ` title="${p.title.replace(/"/g, "'")}"` : ''}>\n${text}${p.cut || p.text.length > 80000 ? '\n[the page was longer; the rest was left out]' : ''}\n</web_page>` });
      }
      st.label = `Read ${hostOf(p.url) || u}`; st.reason = (p.title || (p.pdf ? 'PDF' : '')).slice(0, 120);
    } catch (e) { if (e.name === 'AbortError') throw e; st.label = `Could not read ${hostOf(u) || u}`; st.reason = String(e.message || e).slice(0, 160); }
    st.done = true; queue();
  }
  if (added) saveChats();
}
