'use strict';
// The page that shows a shared chat: the chat as one HTML page that needs nothing else (no scripts, no files of
// its own), with the answers' Markdown turned into HTML. Only text in, text out: nothing here reads or keeps
// anything. Everything a user wrote is escaped, because anyone with the link opens this page.

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// A link's words and address hold no bracket, so that each '[' is looked at once: with brackets in them, a text of
// many '[' took time that grew with its square.
function inline(t) {
  return esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>')
    .replace(/\[([^[\]]+)\]\((https?:\/\/[^\s)[\]]+)\)/g, '<a href="$2" rel="noopener noreferrer nofollow" target="_blank">$1</a>');
}
function mdHtml(md) {
  const out = [], lines = String(md || '').replace(/\r/g, '').split('\n'); let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    const f = /^```(\S*)\s*(.*)$/.exec(l);
    if (f) { const buf = []; i++; while (i < lines.length && !/^```\s*$/.test(lines[i])) buf.push(lines[i++]); i++; out.push(`<div class="code">${f[2] || f[1] ? `<div class="code-h">${esc(f[2] || f[1])}</div>` : ''}<pre>${esc(buf.join('\n'))}</pre></div>`); continue; }
    const h = /^(#{1,4})\s+(.*)$/.exec(l); if (h) { out.push(`<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`); i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(l)) { const rows = []; while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) rows.push(lines[i++]); const cells = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const body = rows.filter(r => !/^\s*\|[\s:|-]+\|\s*$/.test(r)); out.push('<div class="tw"><table>' + body.map((r, k) => '<tr>' + cells(r).map(c => k ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`).join('') + '</tr>').join('') + '</table></div>'); continue; }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) { const ord = /^\s*\d/.test(l), items = []; while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, '')); out.push(`<${ord ? 'ol' : 'ul'}>${items.map(x => `<li>${inline(x)}</li>`).join('')}</${ord ? 'ol' : 'ul'}>`); continue; }
    if (/^>\s?/.test(l)) { const q = []; while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, '')); out.push(`<blockquote>${inline(q.join(' '))}</blockquote>`); continue; }
    if (!l.trim()) { i++; continue; }
    // No block took this line, so it starts a paragraph whatever it starts with: a line the paragraph stops at (one
    // that starts with '|' but has no last bar, say) must still move the page on, or the loop never ends.
    const p = [lines[i++]]; while (i < lines.length && lines[i].trim() && !/^(```|#{1,4}\s|\s*\||\s*([-*•]|\d+[.)])\s|>)/.test(lines[i])) p.push(lines[i++]); out.push(`<p>${inline(p.join('\n')).replace(/\n/g, '<br>')}</p>`);
  }
  return out.join('\n');
}
// The days on the page are those of UTC, the calendar the server keeps its moments on, whatever time zone the server
// runs in: the page looks the same from every server, and says nothing of where the person who shared it lives.
const dayUtc = t => new Date(t).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' });
const hourUtc = t => { const d = new Date(t), two = n => String(n).padStart(2, '0'); return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`; };
// A link with an end says on its page until when it works, so that whoever keeps the address knows: the day and the
// hour, with its zone, as a link ends at a moment and not with its day (one made at 00:30 in Brussels for a day ends at
// 23:30 UTC the next day, which is 00:30 the day after that there). One until stopped says nothing about it.
const until = sh => (Number.isFinite(sh.endsAt) ? ` This link works until ${esc(dayUtc(sh.endsAt))} at ${hourUtc(sh.endsAt)}.` : '');
// A copy that left out the first messages of a long chat (shares.js cleanOf: left, a whole number above 0) says how many,
// above the first message; a copy of before, or a left that is anything else, says nothing.
const leftOut = sh => {
  const n = sh.chat.left;
  if (!Number.isSafeInteger(n) || n < 1) return '';
  return `<p class="left">${n === 1 ? 'The first message of this chat is not in this copy.' : `The first ${n} messages of this chat are not in this copy.`}</p>`;
};
// A copy of one reply and the question before it (Share this reply: shares.js keeps part: true) says so, above the
// messages, where a copy that left messages out says how many.
const onePart = sh => (sh.part === true ? '<p class="left">One reply from a chat.</p>' : '');
// One message of the chat, as the page shows it.
const msgHtml = m => (m.role === 'user'
  ? `<div class="u">${(m.files || []).map(f => `<span class="file">${esc(f)}</span>`).join('')}<div class="bubble">${esc(m.text).replace(/\n/g, '<br>')}</div></div>`
  : `<div class="a">${mdHtml(m.text)}${m.model ? `<div class="meta">${esc(m.model)}</div>` : ''}</div>`);
const sharePage = sh => pageOf(sh, (sh.chat.messages || []).map(msgHtml).join('\n'));
// The same page made a message at a time, giving the event loop back after each, so that one visit of a long shared chat
// never holds the API for everyone else (shares.js answers a visit with it): the largest message, 200,000 characters of
// the slowest lines, is drawn in about 50 ms. stop() is asked before each message; once it says so
// (the visitor left), the making ends with null. A copy whose messages are no list cannot be shown, as with sharePage.
async function sharePageSoon(sh, stop = () => false) {
  const list = sh.chat.messages || [];
  if (!Array.isArray(list)) throw new TypeError('The messages of the shared copy are no list.');
  // Each message becomes bytes as soon as it is drawn, so the heap holds one message's HTML at a time, never the page:
  // the page of a copy of escaped, table or two-byte text is several times the size of the copy.
  const parts = [], NL = Buffer.from('\n');
  for (const m of list) {
    if (stop()) return null;
    if (parts.length) parts.push(NL);
    parts.push(Buffer.from(msgHtml(m)));
    await new Promise(next => setImmediate(next));
  }
  const page = pageOf(sh, MSGS), at = page.indexOf(MSGS);
  return Buffer.concat([Buffer.from(page.slice(0, at)), ...parts, Buffer.from(page.slice(at + MSGS.length))]);
}
// Where the messages go in the page around them (pageOf): a mark no escaped text can hold.
const MSGS = '<\u0000msgs\u0000>';
// The page around the messages, which come as HTML already (msgs).
function pageOf(sh, msgs) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(sh.chat.title || 'Shared chat')} · Sleutel</title><style>
:root{color-scheme:light dark;--bg:#faf9f5;--tx:#1f1e1d;--mu:#6b6a66;--ln:#e5e3dc;--sf:#f0eee6;--ac:#c96442}
@media (prefers-color-scheme:dark){:root{--bg:#262624;--tx:#ece9e1;--mu:#a3a097;--ln:#3b3a37;--sf:#30302e;--ac:#d97757}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);font:16px/1.65 ui-serif,Georgia,serif}
header{border-bottom:1px solid var(--ln);padding:14px 18px;font:600 15px system-ui,sans-serif;display:flex;gap:10px;align-items:center}header span{color:var(--mu);font-weight:400;font-size:13px;margin-left:auto}
main{max-width:46rem;margin:0 auto;padding:24px 16px 80px}.u{display:flex;flex-direction:column;align-items:flex-end;gap:6px;margin:26px 0}
.bubble{background:var(--sf);border-radius:16px;padding:10px 15px;max-width:85%;font:15.5px/1.55 system-ui,sans-serif;white-space:normal;overflow-wrap:anywhere}
.file{font:12.5px system-ui,sans-serif;color:var(--mu);border:1px solid var(--ln);border-radius:8px;padding:3px 8px}
.a{margin:18px 0;overflow-wrap:anywhere}.meta{font:12px system-ui,sans-serif;color:var(--mu);margin-top:6px}
.code{border:1px solid var(--ln);border-radius:10px;overflow:hidden;margin:12px 0}.code-h{font:12px ui-monospace,monospace;color:var(--mu);padding:6px 12px;border-bottom:1px solid var(--ln)}
pre{margin:0;padding:12px;overflow:auto;font:13px/1.5 ui-monospace,Menlo,monospace}code{font:.88em ui-monospace,monospace;background:var(--sf);padding:1px 4px;border-radius:4px}
.tw{overflow:auto}table{border-collapse:collapse;font:14px system-ui,sans-serif;margin:10px 0}td,th{border:1px solid var(--ln);padding:6px 10px;text-align:left}
a{color:var(--ac)}blockquote{border-left:3px solid var(--ln);margin:10px 0;padding-left:12px;color:var(--mu)}footer{color:var(--mu);font:13px system-ui,sans-serif;text-align:center;padding:20px}
.left{color:var(--mu);font:13px system-ui,sans-serif;text-align:center;margin:0 0 8px;padding-bottom:16px;border-bottom:1px solid var(--ln)}
</style></head><body><header>${esc(sh.chat.title || 'Shared chat')}<span>Shared with Sleutel · ${esc(dayUtc(sh.at))}</span></header>
<main>${onePart(sh)}${leftOut(sh)}${msgs}</main><footer>A read-only copy of a chat with AI. Answers can contain mistakes.${until(sh)}</footer></body></html>`;
}
// The page of a link whose end has come (shares.js answers it with 410): it says so, and nothing of the chat.
const endedPage = () => '<!doctype html><meta charset="utf-8"><title>Link ended</title><p style="font-family:system-ui;padding:40px">This link has ended. The person who shared the chat can share it again.</p>';

module.exports = { esc, inline, mdHtml, sharePage, sharePageSoon, endedPage };
