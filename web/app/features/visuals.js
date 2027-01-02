// Visuals in a reply: diagrams, slides, charts and images.
import { I } from '../core/icons.js';
import { $, el, esc } from '../core/dom.js';
import { app } from '../core/app.js';
import { baseOf, keyOf, ready, S } from '../core/settings.js';
import { answerOf } from '../core/chats.js';
import { saveChats, saveSettings } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { closeMenu, heldPick } from '../ui/menu.js';
import { apiError, explain, headers, withoutRetry } from '../chat/api.js';
import { HASHES, loadLib } from '../files/libs.js';
import { saveFile } from '../files/save.js';
import { renderThread } from '../ui/thread.js';
import { autosize } from '../ui/composer.js';
import { cameMasked, maskOn, maskText, readForNames } from './mask.js';
import { subMenu } from '../ui/plusmenu.js';
import { openKeyFor } from '../ui/settings.js';
import { selectEl, setStatus, settingRow } from '../ui/controls.js';
import { refreshPart } from '../ui/settings-pages.js';
import { saveSetting } from '../ui/settings-save.js';

export const VISUAL_HINT = `This app also shows pictures live and lets the user download them. Use them whenever a picture explains better than text:
- Diagrams, schemas, architecture or network drawings, flowcharts, org charts, process maps, timelines, mind maps, infographics, comparison tables with styling, dashboards and posters: write ONE complete, self-contained HTML page in a block opened with \`\`\`html name.html. Use inline CSS and inline SVG (boxes, rounded rectangles, SVG arrows with labels via <marker>, icons drawn in SVG). It is shown as a live picture that the user can open full screen and download as HTML or PNG. Design it well: a title and short subtitle, a legend when colours or line styles mean something, consistent colours, good contrast, readable font sizes (at least 13px), enough spacing, nothing overlapping. A dark or light theme is fine. Google Fonts may be used. Scripts may only come from cdnjs.cloudflare.com or cdn.jsdelivr.net (for example Chart.js, D3, Mermaid); external images, fetch and other sites are blocked, so draw everything yourself.
- Charts and graphs: an HTML page with Chart.js from cdnjs.cloudflare.com, or a hand-drawn SVG chart.
- Simple flowcharts, sequence, class, state, Gantt or ER diagrams may also be written in a \`\`\`mermaid block.
- Presentations with designed slides: an HTML page in \`\`\`html name.html where every slide is a <section class="slide"> of exactly 1280px by 720px (set width and height on .slide, overflow hidden, slides stacked vertically with a small gap). Slides may contain SVG diagrams and charts. The user can download them as PowerPoint, PDF or PNG pictures. Plain text decks can still use the Markdown .pptx format described above.
- Photos, illustrations, drawings, logos, icons and other images: write a detailed visual description in English in a block opened with \`\`\`image (one block per picture). Put "size: wide", "size: square" or "size: tall" on the first line when the shape matters. The app creates the picture with the user's image model. Never say you cannot create images, and never write an image description as plain text instead.
Write at most one sentence outside such blocks unless the user asks for an explanation.`;
export const WANTS_VISUAL = /diagra|schem|flow|chart|grafiek|graph|infograph|visual|tekening|teken|draw|presentat|slide|dia's|foto|photo|image|afbeeld|plaatje|illustr|logo|poster|dashboard|tijdlijn|timeline|mind ?map|kaart|overzicht|architect|netwerk|network|picture|icon/i;
const VIS_CSP = "default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; font-src https://fonts.gstatic.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net data:; script-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net";
// The two libraries a preview loads: mermaid for a diagram, html-to-image for a picture (PNG, PowerPoint, PDF) of a
// page. Each tag carries the hash of HASHES (files/libs.js), so that a changed file is refused in the preview too. The
// hash is read when a page is made, not here: files/libs.js can be evaluated after this module (they import each other
// through chat/system.js).
const MERMAID = 'https://cdnjs.cloudflare.com/ajax/libs/mermaid/10.9.1/mermaid.min.js', HTML_TO_IMAGE = 'https://cdn.jsdelivr.net/npm/html-to-image@1.11.11/dist/html-to-image.js';
let visSeq = 0;
const visFrames = new Map(), imgBusy = new Set();
window.addEventListener('message', e => {
  const d = e.data; if (!d || typeof d.sleutelFrame !== 'string') return;
  const f = visFrames.get(d.sleutelFrame); if (!f || e.source !== f.frame.contentWindow) return;
  f.on(d);
});
const strHash = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); };
const blobOf = u => { const [h, d] = u.split(','), b = atob(d), a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return new Blob([a], { type: h.slice(5).split(';')[0] }); };
// Fits a preview's page to the width of its frame and measures it. The same rule serves both ways a preview is shown:
// from Sleutel's page for a still page (one that runs nothing, measured through the frame's document) and from inside
// the frame for a page that runs its scripts (the helper below, which gets this function by its source, so it uses
// nothing from outside itself). A page wider than its frame is zoomed out. Its height is that of what it draws: the box
// of its root (the body with its margins) or a part of the body that reaches lower, which does not follow the frame; the
// height of the page in the frame (scrollHeight) is never less than the frame, which grew with every report. A page
// that does follow its frame (a body of 100vh with a margin) grows by about as much as the frame did (the frame grows in
// steps, and a step can end on part of a pixel): such a height is the same as the last one, as is one that did not
// change, and is not reported again. last is what was measured before ({ h: -1 } at first) and is updated here.
// The document and its elements are read through the prototypes of the DOM: an element's name or a control in a form
// can stand in for what a document or a form has (<img name="body">, <img name="querySelectorAll">), and the page
// would then be measured wrong, or not at all.
// Gives { h, slides, nh: the height before the zoom, z: the zoom, same }, or null for a page without a body.
function fitDoc(doc, win, last) {
  var D = Document.prototype, E = Element.prototype, get = function (o, P, k) { return Object.getOwnPropertyDescriptor(P, k).get.call(o); };
  var b = get(doc, D, 'body'), root = get(doc, D, 'documentElement');
  if (!b || !root) return null;
  b.style.zoom = '';
  var nat = Math.max(root.scrollWidth, b.scrollWidth), nh = E.getBoundingClientRect.call(root).height;
  for (var c = get(b, E, 'firstElementChild'); c; c = get(c, E, 'nextElementSibling')) nh = Math.max(nh, E.getBoundingClientRect.call(c).bottom + win.scrollY);
  nh = Math.ceil(nh);
  var z = Math.min(1, (win.innerWidth - 2) / nat);
  if (z < 0.999) b.style.zoom = z; else z = 1;
  var h = z < 1 ? Math.ceil(nh * z) : nh, i = win.innerHeight, s = D.querySelectorAll.call(doc, 'section.slide').length;
  var same = last.h >= 0 && s === last.s && (i === last.i ? h === last.h : Math.abs(h - last.h - (i - last.i)) <= 2);
  last.h = h; last.i = i; last.s = s;
  return { h: h, slides: s, nh: nh, z: z, same: same };
}
// Runs inside a preview that runs its scripts: reports its height and number of slides (fitDoc), and turns the page or
// each slide into PNG on request. Like fitDoc it reads the body and the slides through the prototypes, so that an
// element's name cannot stand in for them; what goes wrong is said, rather than leaving a button that waits. nonce: the
// one of the page's policy, for a page that runs only Sleutel's own scripts (visDoc).
function visHelper(id, nonce = '') {
  return `<script${nonce ? ` nonce="${nonce}"` : ''}>(function(){var ID=${JSON.stringify(id)},fitDoc=(${fitDoc.toString()}),last={h:-1,i:0,s:0},busy=0,D=Document.prototype;
function BODY(){return Object.getOwnPropertyDescriptor(D,'body').get.call(document)}function ROOT(){return Object.getOwnPropertyDescriptor(D,'documentElement').get.call(document)}
function fail(err){parent.postMessage({sleutelFrame:ID,error:String(err&&err.message||err)},'*')}
function fit(){if(!BODY())return;busy=1;var r=null;try{r=fitDoc(document,window,last)}catch(e){}busy=0;if(r&&!r.same)parent.postMessage({sleutelFrame:ID,h:r.h,slides:r.slides},'*')}
addEventListener('load',function(){fit();setTimeout(fit,400);setTimeout(fit,1500)});addEventListener('resize',fit);
var raf=0;try{new ResizeObserver(function(){if(!busy&&!raf)raf=requestAnimationFrame(function(){raf=0;fit()})}).observe(BODY()||ROOT())}catch(e){}
function clear(c){return !c||c==='transparent'||/rgba\\(\\s*0,\\s*0,\\s*0,\\s*0\\s*\\)/.test(c)}
function bg(el){var c=getComputedStyle(el).backgroundColor;if(clear(c))c=getComputedStyle(BODY()).backgroundColor;if(clear(c))c=getComputedStyle(ROOT()).backgroundColor;return clear(c)?'#ffffff':c}
function shoot(d){try{var b=BODY(),m=fitDoc(document,window,{h:-1,i:0,s:0});b.style.zoom='';var done0=function(){if(m.z<1)b.style.zoom=m.z};var els=d.slides?[].slice.call(D.querySelectorAll.call(document,'section.slide')):[b];var out=[],i=0}catch(err){return fail(err)}
(function next(){if(i>=els.length){done0();parent.postMessage({sleutelFrame:ID,png:out},'*');return}var el=els[i++];
try{var w=d.slides?el.offsetWidth:Math.max(ROOT().scrollWidth,b.scrollWidth),h=d.slides?el.offsetHeight:m.nh;
htmlToImage.toPng(el,{pixelRatio:d.scale||2,backgroundColor:bg(el),skipFonts:true,width:w,height:h,style:d.slides?{margin:'0'}:{margin:'0'}})
.then(function(u){out.push(u);next()},function(err){done0();fail(err)})}catch(err){done0();fail(err)}})()}
addEventListener('message',function(e){var d=e.data;if(d&&d.refit===ID)return fit();if(!d||d.capture!==ID)return;if(window.htmlToImage)return shoot(d);
var s=document.createElement('script');s.integrity='${HASHES[HTML_TO_IMAGE]}';s.crossOrigin='anonymous';s.src='${HTML_TO_IMAGE}';s.onload=function(){shoot(d)};
s.onerror=function(){fail('the picture tool could not be loaded')};(ROOT()||document).appendChild(s)})})();<\/script>`;
}
// The page shown in the preview. Our security policy comes first, before anything of the page, so the page can't load
// anything from other sites (except the allowed script and font hosts) or send data anywhere, nor look up the names of
// the sites it links to; and the doctype before it puts the page in standards mode, whatever it starts with. With run,
// or for a Mermaid diagram, the page gets the helper that measures it and makes its pictures; a still page gets no
// script of ours (none of its own would run either).
// A Mermaid diagram runs at once, without a click: Mermaid draws with code. So a fault in how Mermaid cleans the text of
// a diagram must not run code of the reply (Mermaid 10.9.1 puts a sequence-diagram label that holds $$ into the page as
// HTML, uncleaned, to measure it). Its page runs only Sleutel's own two scripts, by a nonce made for this page, and the
// two library files: no other inline script and no handler on an element (onerror=, onload=).
function visDoc(kind, raw, id, run) {
  const nonce = kind === 'mermaid' ? [...crypto.getRandomValues(new Uint8Array(16))].map(x => x.toString(16).padStart(2, '0')).join('') : '';
  const policy = nonce ? VIS_CSP.replace(/script-src [^;]*/, `script-src 'nonce-${nonce}' ${MERMAID} ${HTML_TO_IMAGE}`) : VIS_CSP;
  const meta = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="x-dns-prefetch-control" content="off">`;
  const helper = run || kind === 'mermaid' ? visHelper(id, nonce) : '', dark = document.documentElement.dataset.theme === 'dark';
  if (kind === 'svg') return `<!doctype html><html><head>${meta}<style>html,body{margin:0;background:transparent}body{display:flex;justify-content:center;padding:8px}svg{max-width:100%;height:auto}</style></head><body>${raw}${helper}</body></html>`;
  if (kind === 'mermaid') return `<!doctype html><html><head>${meta}<style>html,body{margin:0;background:${dark ? '#1b1a18' : '#ffffff'}}body{padding:18px;display:flex;justify-content:center;font-family:system-ui,sans-serif;color:${dark ? '#ece8df' : '#222'}}</style></head><body><pre class="mermaid">${esc(raw)}</pre>`
    + `<script src="${MERMAID}" integrity="${HASHES[MERMAID]}" crossorigin="anonymous"><\/script><script nonce="${nonce}">try{mermaid.initialize({startOnLoad:false,securityLevel:'strict',theme:'${dark ? 'dark' : 'default'}'});mermaid.run().then(function(){dispatchEvent(new Event('resize'))}).catch(function(e){document.body.textContent='This diagram could not be drawn: '+(e&&e.message||e)})}catch(e){document.body.textContent='This diagram could not be drawn.'}<\/script>${helper}</body></html>`;
  const doc = '<!doctype html>' + meta + raw, at = doc.toLowerCase().lastIndexOf('</body>');
  return at >= 0 ? doc.slice(0, at) + helper + doc.slice(at) : doc + helper;
}
// The two ways a preview's frame is sandboxed. Still: Sleutel can read and measure the page, and nothing in it runs (no
// script, no form, no pop-up, no download). With its scripts: the page runs in an origin of its own, which sees nothing
// of Sleutel. A frame with both would run the page as Sleutel itself: it could take its sandbox off and read the chats
// and the keys. So no frame ever gets both.
const SANDBOX = Object.freeze({ still: 'allow-same-origin', scripts: 'allow-scripts' });
// Gives the frame the sandbox of mode, then its page: a frame takes its sandbox when it loads a page, so the sandbox
// has to be there first. Refuses a mode it does not know and a sandbox with both tokens.
function setSandbox(frame, mode, page) {
  const value = Object.hasOwn(SANDBOX, mode) ? SANDBOX[mode] : '', tokens = value.split(/\s+/);
  if (!value || tokens.includes('allow-scripts') && tokens.includes('allow-same-origin')) throw new Error('A preview cannot run its scripts with the rights of Sleutel.');
  frame.setAttribute('sandbox', value);
  frame.srcdoc = page;
}
// A still page cannot see its frame get wider or narrower, nor its body grow, as the helper of a page that runs does:
// Sleutel fits it again when the width of its frame changes (a window, a panel, Full screen) and when its body grows or
// shrinks later (an animation, a part that opens). The body is read through the prototype, so that an element's name
// cannot stand in for it. A frame that is taken off the page is let go, with its body.
// stillFits: what is followed (a frame, or the body of its still page) -> { frame, fit, unwatch }.
const stillFits = new WeakMap(), BODY = Object.getOwnPropertyDescriptor(Document.prototype, 'body').get;
const stillSizes = new ResizeObserver(es => { for (const e of es) {
  const s = stillFits.get(e.target);
  if (!s || !s.frame.isConnected) { if (s) s.unwatch(); else stillSizes.unobserve(e.target); continue; }
  requestAnimationFrame(s.fit);       // after this round of the observer: a fit changes the frame's height
} });
// The picture buttons of a still page let it run first (capture in visualCard): their tips say so.
const RUNS_FIRST = 'The page runs its code first.';
const RUN_SCRIPTS = 'Let this page run its code. It cannot see your chats or keys, but it may still reach the internet.';
// The pages the person let run, each by the chat and the block it is in (runKey): the thread is drawn anew for every
// change (a message, a chat switch, a copy of the chat from a pull), and each time its cards are new, so without this
// every redraw would undo the choice and ask again. Kept for the session only: after a reload every page starts still.
// The key holds the whole text of the block, not a hash of it: a reply could be written to share the hash of a page
// the person let run, and so run without being asked. It grows only by the person's own clicks.
const chosenRuns = new Set();
const runKey = (chatId, kind, raw) => chatId + '\n' + kind + '\n' + raw;
async function pngsToPptx(pngs, name) {
  await loadLib('pptx');
  const p = new PptxGenJS(); p.layout = 'LAYOUT_16x9'; p.title = name.replace(/\.pptx$/, '');
  pngs.forEach(u => p.addSlide().addImage({ data: u, x: 0, y: 0, w: 10, h: 5.625 }));
  saveFile(name, await p.write({ outputType: 'blob' }));
}
async function pngsToPdf(pngs, name) {
  await loadLib('pdf');
  await new Promise(ok => pdfMake.createPdf({ pageSize: { width: 960, height: 540 }, pageMargins: [0, 0, 0, 0], content: pngs.map((u, i) => ({ image: u, width: 960, height: 540, ...(i ? { pageBreak: 'before' } : {}) })) })
    .getBlob(b => { saveFile(name, b); ok(); }));
}
// What a picture of a preview that could not be made says (PNG, PowerPoint, PDF, Slides as PNG): a picture tool that could
// not load (html-to-image in the frame, or the PowerPoint, PDF or zip tool of the page, whose files/libs.js loadLib says
// 'load') says to check the connection; a picture that took too long, or that waits for the one being made, says so as
// it is; anything else names the picture that could not be made from the page (failed), never a word of the tool.
const TOOL_DOWN = /^(?:the picture tool could not be loaded|Zip tool missing|load)$/, AS_IT_IS = /^(?:Making the picture took too long|Already busy with a picture)$/;
const pictureFailed = (e, failed) => { const m = (e && e.message) || ''; return TOOL_DOWN.test(m) ? 'The picture tool could not load. Check your internet connection and try again.' : AS_IT_IS.test(m) ? m : failed; };
// A card that shows the picture a block draws: raw is its text, kind 'html', 'svg' or 'mermaid', file its name, codeWrap
// the box of its code (folded away under Code). opts: { key }, which block of which chat it is (runKey; visualBlock
// gives it): once the person lets that page run, every card drawn for it later in the session runs at once. Without a
// key the card starts still and remembers nothing.
export function visualCard(raw, kind, file, codeWrap, opts = {}) {
  const id = 'v' + (++visSeq) + Math.random().toString(36).slice(2, 7), base = file.replace(/\.[a-z0-9]+$/i, '') || 'picture';
  const key = opts && typeof opts.key === 'string' ? opts.key : '';
  const card = el('div', 'vis'), head = el('div', 'code-head'), tools = el('div', 'code-tools');
  const nm = el('span', 'code-name is-file', I.image); const nt = el('span'); nt.textContent = file; nm.appendChild(nt); nm.title = file; head.append(nm, tools);
  const frame = el('iframe', 'vis-frame'); frame.setAttribute('referrerpolicy', 'no-referrer'); frame.setAttribute('loading', 'lazy');
  frame.title = file; frame.style.height = kind === 'mermaid' || kind === 'svg' ? '260px' : '420px';
  // A page of HTML or an SVG starts still, and runs its code only after Run scripts, or at once when the person let this
  // page of this chat run before in the session. Mermaid draws its diagram with code, so its frame always runs scripts:
  // only Sleutel's own and the library's (visDoc), and the diagram's text adds no link of its own (securityLevel 'strict').
  let mode = kind === 'mermaid' || (key && chosenRuns.has(key)) ? 'scripts' : 'still', slides = 0, pending = null, runBtn = null, reported = false, last = { h: -1 }, fitWidth = -1;
  const waiting = [];
  setSandbox(frame, mode, visDoc(kind, raw, id, mode === 'scripts'));
  for (const [k, v] of visFrames) if (v.seen && !v.frame.isConnected) visFrames.delete(k);
  const rec = { frame, seen: false, on: d => {
    rec.seen = true;
    // A change of 2 px or less is left alone, so that the frame does not creep.
    if (d.h && !card.classList.contains('is-max')) { const h = Math.min(Math.max(d.h + 2, 80), 1500); if (Math.abs(h - (parseFloat(frame.style.height) || 0)) > 2) frame.style.height = h + 'px'; }
    if (typeof d.slides === 'number' && d.slides !== slides) { slides = d.slides; paint(); }
    if (d.png || d.error) { const p = pending; pending = null; if (p) p(d); }
    if (mode === 'scripts' && !reported) { reported = true; for (const ok of waiting.splice(0)) ok(); }     // the helper is there
  } };
  visFrames.set(id, rec);
  // A still page is measured from here, with the helper's rule (fitDoc): once it has loaded, again after 0.4 and 1.5 s
  // (pictures and fonts that came later), when its frame gets wider or narrower, when its body grows or shrinks, and on
  // Full screen.
  let body = null;
  const unwatch = () => { stillSizes.unobserve(frame); if (body) { stillSizes.unobserve(body); body = null; } };
  const fitStill = () => {
    const doc = mode === 'still' && frame.contentDocument;
    // Not loaded yet: the frame still holds its first, empty page. Its address is read from its location, which no
    // element of the page can stand in for (document.URL can be one named URL).
    if (!doc || frame.contentWindow.location.href !== 'about:srcdoc') return;
    fitWidth = frame.clientWidth;
    let r = null;
    try { r = fitDoc(doc, frame.contentWindow, last); } catch { return; }      // a page that cannot be measured keeps its height
    if (r && !r.same) rec.on({ h: r.h, slides: r.slides });
  };
  stillFits.set(frame, { frame, fit: () => { if (frame.clientWidth !== fitWidth) fitStill(); }, unwatch });
  frame.addEventListener('load', () => {
    if (mode !== 'still') return;
    last = { h: -1 }; fitStill(); setTimeout(fitStill, 400); setTimeout(fitStill, 1500);
    unwatch(); stillSizes.observe(frame);
    try { body = BODY.call(frame.contentDocument); } catch { body = null; }
    if (body) { stillFits.set(body, { frame, fit: fitStill, unwatch }); stillSizes.observe(body); }
  });
  const refit = () => { if (mode === 'still') fitStill(); else if (frame.contentWindow) frame.contentWindow.postMessage({ refit: id }, '*'); };
  // Lets the page run its code: its frame loads it again with allow-scripts alone and the helper, which measures it from
  // then on and makes its pictures. The button is gone at once; one that had the focus gives it to the next one. The
  // choice is kept for the block (also when a picture asked for it: the person sees the page run, and a redraw that
  // turned it still again would show Run scripts once more on a page that already ran).
  const toScripts = () => {
    if (mode !== 'still') return;
    if (key) chosenRuns.add(key);
    mode = 'scripts'; reported = false; unwatch();
    setSandbox(frame, 'scripts', visDoc(kind, raw, id, true));
    for (const [b, t] of tips) b.title = t;
    if (runBtn) { const had = document.activeElement === runBtn; runBtn.remove(); runBtn = null; if (had && tools.firstElementChild) tools.firstElementChild.focus(); }
  };
  // The helper's first report, once the page runs: a picture is asked for only when the helper is there to make it.
  const started = () => reported ? Promise.resolve() : new Promise((ok, no) => { waiting.push(ok); setTimeout(() => no(new Error('The page did not start in time')), 30000); });
  // PNG, PowerPoint, PDF and Slides as PNG: a still page has no helper to draw it, so it runs its scripts first.
  const capture = async asSlides => { toScripts(); await started(); return new Promise((ok, no) => {
    if (pending) return no(new Error('Already busy with a picture'));
    pending = d => d.png ? ok(d.png) : no(new Error(d.error || 'failed'));
    frame.contentWindow.postMessage({ capture: id, slides: asSlides }, '*');
    setTimeout(() => { if (pending) { pending = null; no(new Error('Making the picture took too long')); } }, 90000);
  }); };
  // The picture buttons with their tips, which lose RUNS_FIRST once the page runs: the bar is not drawn anew then, as
  // a button may be busy making a picture.
  let tips = [];
  const tip = (b, t) => { tips.push([b, t]); b.title = mode === 'still' ? `${t}. ${RUNS_FIRST}` : t; return b; };
  const btn = (label, icon, fn, title) => { const b = el('button', 'code-copy', icon + `<span>${label}</span>`); b.type = 'button'; if (title) b.title = title; b.addEventListener('click', fn); tools.appendChild(b); return b; };
  const busy = async (b, label, job, failed) => { const was = b.innerHTML; b.disabled = true; b.innerHTML = `<span>${label}</span>`; try { await job(); } catch (e) { toast(pictureFailed(e, failed)); } finally { b.disabled = false; b.innerHTML = was; } };
  function paint() {
    tools.textContent = ''; tips = [];
    runBtn = mode === 'still' ? btn('Run scripts', I.play, toScripts, RUN_SCRIPTS) : null;
    btn('Code', I.codeIco, () => { codeWrap.hidden = !codeWrap.hidden; }, 'Show or hide the code');
    const fs = btn(card.classList.contains('is-max') ? 'Close' : 'Full screen', card.classList.contains('is-max') ? I.x : I.expand, () => { const on = card.classList.toggle('is-max'); document.body.style.overflow = on ? 'hidden' : ''; paint(); setTimeout(refit, 50); });
    const ext = { html: 'html', svg: 'svg', mermaid: 'mmd' }[kind];
    btn(ext.toUpperCase(), I.down, () => { saveFile(`${base}.${ext}`, raw + '\n', kind === 'svg' ? 'image/svg+xml' : kind === 'html' ? 'text/html;charset=utf-8' : 'text/plain;charset=utf-8'); toast(`${base}.${ext} downloaded`); });
    const png = tip(btn('PNG', I.down, () => busy(png, 'Making PNG…', async () => { const out = await capture(false); saveFile(`${base}.png`, blobOf(out[0])); toast(`${base}.png downloaded`); }, 'The picture could not be made from this page.')), 'Download as a picture');
    if (slides > 0) {
      const pp = tip(btn(`PowerPoint (${slides})`, I.down, () => busy(pp, 'Making slides…', async () => { const out = await capture(true); await pngsToPptx(out, `${base}.pptx`); toast(`${base}.pptx downloaded`); }, 'The slides could not be made from this page.')), 'Download the slides as PowerPoint');
      const pf = tip(btn('PDF', I.down, () => busy(pf, 'Making PDF…', async () => { const out = await capture(true); await pngsToPdf(out, `${base}.pdf`); toast(`${base}.pdf downloaded`); }, 'The PDF could not be made from this page.')), 'Download the slides as PDF');
      const zp = tip(btn('Slides as PNG', I.down, () => busy(zp, 'Making pictures…', async () => { const out = await capture(true); if (!window.JSZip) throw new Error('Zip tool missing'); const z = new JSZip(); out.forEach((u, i) => z.file(`${base}-${String(i + 1).padStart(2, '0')}.png`, blobOf(u))); saveFile(`${base}-slides.zip`, await z.generateAsync({ type: 'blob' })); toast(`${out.length} slides downloaded`); }, 'The pictures of the slides could not be made from this page.')), 'Download each slide as a picture');
    }
  }
  paint();
  card.addEventListener('keydown', e => { if (e.key === 'Escape' && card.classList.contains('is-max')) { card.classList.remove('is-max'); document.body.style.overflow = ''; paint(); } });
  card.append(head, frame);
  return card;
}
// For the list of block kinds that main.js gives to ui/markdown.js: a finished block of Mermaid, SVG or a page of
// HTML is shown as the picture it draws, with the code folded away inside the card.
const visualKindOf = b => b.lang === 'mermaid' || /\.mmd$/i.test(b.file) ? 'mermaid' : b.lang === 'svg' || /\.svg$/i.test(b.file) || (b.lang === 'xml' && /^\s*<svg[\s>]/i.test(b.raw)) ? 'svg'
  : (b.lang === 'html' || /\.html?$/i.test(b.file)) && /<(svg|div|section|body|table|canvas|style|main|header)[\s>]/i.test(b.raw) ? 'html' : '';
export const visualBlock = {
  wants: b => b.final && !!visualKindOf(b),
  buttons: () => [],
  extend(b, { wrap }) {
    // A block in a chat is known again by the chat's id and its text, so that Run scripts holds for it; outside a chat
    // (Compare, the canvas) a card starts still each time.
    const kind = visualKindOf(b), chat = b.ctx && b.ctx.chat, opts = chat && chat.id ? { key: runKey(chat.id, kind, b.raw) } : {};
    const card = visualCard(b.raw, kind, b.named ? b.file.split('/').pop() : { mermaid: 'diagram.mmd', svg: 'drawing.svg', html: 'page.html' }[kind], wrap, opts);
    wrap.replaceWith(card); card.appendChild(wrap); wrap.hidden = true;
  },
};
/* ---- images: ```image blocks are drawn by the user's OpenAI image model ---- */
// What imageModel says when the account lists models but none that draws pictures: the list came, so it was loaded.
const NO_IMAGE_MODEL = 'Your OpenAI account has no image model available.';
// OpenAI is given MODELS_MS to list the models of the key: a request that never ends would leave + › Create › Image model
// and Settings › Tools › Pictures waiting for ever, with nothing on the screen. An answer that does not come in time, and
// one that is no JSON (a page of a captive portal in the place of OpenAI's), say so in words of their own, which
// chat/api.js explain gives as they are, never the browser's words about the page.
const MODELS_MS = 20000, NO_ANSWER = 'OpenAI did not answer in time. Try again in a moment.', NOT_PROPER = 'OpenAI did not answer properly. Try again in a moment.';
const openaiSays = t => Object.assign(new Error(t), { provider: 'openai' });
const late = e => !!e && e.name === 'TimeoutError';
async function imageModel(force) {
  if (!force && S.imageModel && Array.isArray(S.imageModels) && S.imageModels.includes(S.imageModel)) return S.imageModel;
  let res, got;
  try { res = await fetch(baseOf('openai') + '/models', { headers: headers('openai', keyOf('openai')), signal: AbortSignal.timeout(MODELS_MS) }); }
  catch (e) { throw late(e) ? openaiSays(NO_ANSWER) : e; }
  if (!res.ok) throw await apiError(res, 'openai');
  try { got = await res.json(); } catch (e) { throw openaiSays(late(e) ? NO_ANSWER : NOT_PROPER); }
  const ids = ((got && Array.isArray(got.data) && got.data) || []).map(m => m && m.id)
    .filter(id => typeof id === 'string' && /^(gpt-image|chatgpt-image|dall-e)/i.test(id) && !/\d{4}-\d{2}-\d{2}$/.test(id));
  const score = id => /dall-e-2/.test(id) ? 0 : /dall-e-3/.test(id) ? 1 : 2 + parseFloat((id.match(/(\d+(?:\.\d+)?)/) || [0, 0])[1]) - (/mini/.test(id) ? 0.5 : 0);
  ids.sort((a, b) => score(b) - score(a));
  if (!ids.length) throw new Error(NO_IMAGE_MODEL);
  S.imageModels = ids; if (!ids.includes(S.imageModel)) S.imageModel = ids[0]; saveSettings();
  return S.imageModel;
}
function parseImageBlock(raw) {
  let size = 'square', prompt = raw.trim();
  const sm = prompt.match(/^size:\s*([a-z]+)\s*(?:\n|$)/i); if (sm) { size = sm[1].toLowerCase(); prompt = prompt.slice(sm[0].length).trim(); }
  return { size, prompt, key: 'i' + strHash(size + '|' + prompt) };
}
const NEED_KEY = 'Creating pictures needs an OpenAI key. Add one in Settings › Models & keys.';
// The ```image blocks of a message, by their key.
const IMAGE_BLOCK = /```(?:image|imagine|picture)[^\n]*\n([\s\S]*?)```/g;
const holds = (m, key) => !!m && m.role === 'assistant' && [...answerOf(m).matchAll(IMAGE_BLOCK)].some(x => parseImageBlock(x[1]).key === key);
// The chat and the message of a picture as they are kept now. A sync pull can put new copies of them in their place
// while the picture is made, or before a click: the chat is found again by its id, and the message at its place in
// it, or else the one that holds the block.
function whereNow(chat, m, key) {
  const c = app.chats.find(x => x.id === chat.id) || chat, i = chat.messages.indexOf(m);
  if (c.messages[i] === m || holds(c.messages[i], key)) return { chat: c, m: c.messages[i] };
  const found = [...c.messages].reverse().find(x => holds(x, key));
  return found ? { chat: c, m: found } : { chat, m };
}
async function makeImage(chat, m, key, prompt, size) {
  if (imgBusy.has(key)) return; imgBusy.add(key);
  // Lock when idle (ui/lock.js) waits for the picture: a lock would drop a picture that is paid for.
  app.asking++;
  // What could not be made says why in the words of a reply, without its advice to choose Retry: the block has Try again
  // (chat/api.js withoutRetry).
  let out;
  try {
    if (!ready('openai')) throw Object.assign(new Error(NEED_KEY), { needKey: true });
    const model = await imageModel(), dalle = /^dall-e/i.test(model);
    const sz = /wide|landscape/.test(size) ? (dalle ? '1792x1024' : '1536x1024') : /tall|portrait/.test(size) ? (dalle ? '1024x1792' : '1024x1536') : '1024x1024';
    // Under the privacy mask the local model reads the description for names first: a reply written on this computer
    // was not read before (features/mask.js readForNames). One in a reply that came back under the mask holds no name the
    // mask does not know. What the local model could not read, the screen says.
    const masked = maskOn(chat, 'openai');
    if (masked && !cameMasked(m)) await readForNames(chat, null, { texts: [prompt] });         // holds the picture when not all was read
    const sent = masked ? maskText(chat, prompt) : prompt;
    const res = await fetch(baseOf('openai') + '/images/generations', { method: 'POST', headers: headers('openai', keyOf('openai')),
      body: JSON.stringify({ model, prompt: sent, size: sz, n: 1, ...(dalle ? { response_format: 'b64_json' } : {}) }) });
    if (!res.ok) throw await apiError(res, 'openai');
    const j = await res.json(), d = j.data && j.data[0];
    if (!d || !d.b64_json) throw new Error('The image service sent no picture.');
    out = { data: d.b64_json, mime: 'image/png', model, size: sz, masked: sent !== prompt, at: Date.now() };
  } catch (e) { out = { error: e.needKey ? e.message : withoutRetry(explain(e, 'openai', 'picture')), needKey: !!e.needKey, at: Date.now() }; }
  finally {
    // Into the message as it is kept now: a picture written into a copy that a pull replaced would be lost, and its
    // block would start a second request.
    const at = whereNow(chat, m, key);
    at.m.images = { ...(at.m.images || {}), [key]: out };
    imgBusy.delete(key); app.asking--; saveChats();
    if (app.currentId === at.chat.id && !app.streaming) { const s = $('scroll'), top = s.scrollTop; renderThread(); s.scrollTop = top; }
  }
}
// ctx is { chat, m }, the chat and the message the block is in; without it the picture is not made.
export function imageCard(raw, final, ctx = null) {
  const { size, prompt, key } = parseImageBlock(raw);
  const card = el('div', 'vis vis-image'), head = el('div', 'code-head'), tools = el('div', 'code-tools');
  const nm = el('span', 'code-name', I.image); const nt = el('span'); nt.textContent = 'Image'; nm.appendChild(nt); head.append(nm, tools); card.appendChild(head);
  const body = el('div'), pr = el('div', 'vis-prompt'); pr.textContent = prompt; pr.hidden = true;
  const btn = (label, icon, fn) => { const b = el('button', 'code-copy', icon + `<span>${label}</span>`); b.type = 'button'; b.addEventListener('click', fn); tools.appendChild(b); return b; };
  btn('Description', I.doc, () => { pr.hidden = !pr.hidden; });
  const res = ctx && ctx.m.images && ctx.m.images[key];
  // A new request, for the message as it is kept now; what it held for this block goes (a copy of its pictures, which a
  // branch may share).
  const start = () => {
    if (!ctx) return;
    const at = whereNow(ctx.chat, ctx.m, key); at.m.images = { ...(at.m.images || {}) }; delete at.m.images[key];
    makeImage(at.chat, at.m, key, prompt, size); renderThread();
  };
  if (!final || !ctx) body.innerHTML = '<div class="vis-wait">Writing the description…</div>';
  else if (res && res.data) {
    const img = el('img', 'vis-img'); img.src = `data:${res.mime || 'image/png'};base64,${res.data}`; img.alt = prompt.slice(0, 200); body.appendChild(img);
    nt.textContent = `Image · ${res.model}${res.masked ? ' · private values hidden' : ''}`;
    btn('PNG', I.down, () => { saveFile(`image-${key.slice(1, 7)}.png`, blobOf(img.src)); toast('Image downloaded'); });
    btn('New version', I.retry, start);
  } else if (res && res.error) {
    const er = el('div', 'vis-err'); er.textContent = res.error; body.appendChild(er);
    if (res.needKey) { const b = el('button', 'btn btn-small'); b.textContent = 'Open settings'; b.addEventListener('click', () => openKeyFor('openai')); er.appendChild(b); }
    btn('Try again', I.retry, start);
  } else {
    // Only a picture of the last reply, written in the last 15 minutes, is made by itself; older ones wait for a click,
    // so that a second device, or the reply before it, does not pay twice. So does one of a reply the person edited
    // (ui/versions.js editReply): Save makes it the last message of a chat changed just now, and a description they
    // changed is no request of theirs to pay for a picture.
    const last = ctx.chat.messages[ctx.chat.messages.length - 1] === ctx.m, fresh = last && !Number.isFinite(ctx.m.edited) && Date.now() - (ctx.chat.updatedAt || 0) < 15 * 60e3;
    if (imgBusy.has(key) || (fresh && ready('openai'))) {
      body.innerHTML = `<div class="vis-wait"><span class="live-dot"></span>Creating the picture${S.imageModel ? ` with ${esc(S.imageModel)}` : ''}…</div>`;
      if (!imgBusy.has(key)) setTimeout(() => makeImage(ctx.chat, ctx.m, key, prompt, size));
    } else if (!ready('openai')) {
      const er = el('div', 'vis-err'); er.textContent = NEED_KEY; const b = el('button', 'btn btn-small'); b.textContent = 'Open settings'; b.addEventListener('click', () => openKeyFor('openai')); er.appendChild(b); body.appendChild(er);
    } else { const w = el('div', 'vis-wait'), b = el('button', 'btn btn-small btn-primary'); b.textContent = 'Create this picture'; b.addEventListener('click', start); w.appendChild(b); body.appendChild(w); }
  }
  card.append(body, pr);
  return card;
}
// For the list of block drawers that main.js gives to ui/markdown.js: a block that describes an image is shown as
// that image, made for the chat and the message the block is in.
export const imageBlock = {
  wants: b => b.lang === 'image' || b.lang === 'imagine' || b.lang === 'picture',
  draw: b => imageCard(b.raw, b.final, b.ctx),
};
/* ---- the Create menu: starters for the things above ---- */
function starter(text) { const i = $('input'); i.value = text + (i.value.trim() ? i.value.trim() : ''); i.focus(); i.setSelectionRange(i.value.length, i.value.length); autosize(); }
export function openCreateMenu() {
  subMenu([
    { label: 'Diagram or schema', sub: 'Architecture, network, process, who talks to whom', icon: I.spark, run: () => starter('Make a clear diagram (HTML with SVG) of: ') },
    { label: 'Presentation', sub: 'Designed slides, download as PowerPoint, PDF or PNG', icon: I.doc, run: () => starter('Make a presentation with nicely designed slides (HTML slides) about: ') },
    { label: 'Image or photo', sub: ready('openai') ? `Drawn by ${S.imageModel || 'your OpenAI image model'}` : 'Needs an OpenAI key', icon: I.image, run: () => starter('Make an image of: ') },
    { label: 'Chart', sub: 'Bar, line, pie, from your numbers or a file', icon: I.spark, run: () => starter('Make a chart of: ') },
    { label: 'Infographic or poster', icon: I.spark, run: () => starter('Make an infographic about: ') },
    { label: 'Timeline', icon: I.spark, run: () => starter('Make a timeline of: ') },
    { label: 'Mind map', icon: I.spark, run: () => starter('Make a mind map about: ') },
    { label: 'Flowchart (Mermaid)', icon: I.spark, run: () => starter('Make a Mermaid flowchart of: ') },
    { label: 'Dashboard or web page', sub: 'Interactive after Run scripts', icon: I.spark, run: () => starter('Make an interactive page that: ') },
    { label: 'Word, Excel or PowerPoint file', icon: I.doc, run: () => starter('Make a file (Word/Excel/PowerPoint) with: ') },
    { heading: 'Images' },
    { label: 'Image model', right: S.imageModel || 'automatic', icon: I.image, menu: true, run: openImageModelMenu },
  ], { note: 'Previews show the page still. Run scripts lets its code run in a closed box: it cannot see your chats or keys, but it may still reach the internet. Images are made by OpenAI with your own key.' });
}
// The line of the + menu that opens the Create menu.
export const createEntry = () => ({ label: 'Create', sub: 'Diagrams, presentations, images, charts and more', icon: I.spark, menu: true, run: openCreateMenu });
// The / commands that put the start of a request in the message box, for the user to finish, as the Create menu does.
export const diagramCommand = { name: 'diagram', note: 'make a diagram', run: () => starter('Make a clear diagram (HTML with SVG) of: ') };
export const imageCommand = { name: 'image', note: 'make an image', run: () => starter('Make an image of: ') };
export const slidesCommand = { name: 'slides', note: 'make a presentation', run: () => starter('Make a presentation with nicely designed slides (HTML slides) about: ') };
// The image model: a pick-one list, which opens on the current choice. Back leads to the Create menu.
// With a key it asks OpenAI for the image models first: the line that opened it goes along (from), so that Esc goes back
// to the Create menu, on that line, as Back does (ui/menu.js). What went wrong when OpenAI could not be asked is said in
// the words of a reply without its Retry (chat/api.js explain), never the service's own text, which can hold a piece of
// the key, nor the browser's 'Failed to fetch'; a list left empty because OpenAI could not be asked says the models could
// not be loaded, and one left empty because the account lists no image model says there is none to choose (the key is
// there already, so the usual note, about adding one, would not help).
async function openImageModelMenu() {
  const from = heldPick();
  if (!ready('openai')) { subMenu([{ label: 'Add an OpenAI key first', icon: I.key(16, 1.8), dialog: true, run: () => { closeMenu(); openKeyFor('openai'); } }], { note: 'Images are made by OpenAI, with your own key.' }, openCreateMenu); return; }
  let failed = false, none = false;
  try { await imageModel(true); } catch (e) { none = !!e && e.message === NO_IMAGE_MODEL; failed = !none; toast(withoutRetry(explain(e, 'openai', 'picture'))); }
  const ids = S.imageModels || [];
  const note = !ids.length && failed ? 'The image models could not be loaded.' : !ids.length && none ? 'No image model to choose from with this key.'
    : 'The best model is picked automatically when you add a key.';
  subMenu(ids.map(id => ({ label: id, checked: id === S.imageModel, run: () => { S.imageModel = id; saveSettings(); openImageModelMenu(); } })),
    { note, pick: true, from }, openCreateMenu);
}

/* ---- Settings › Tools › Pictures: the image model, the same as + › Create › Image model ---- */
const MODEL = { label: 'Image model', el: { id: 'picModel' }, get: () => S.imageModel || '', set: v => { S.imageModel = v; } };
const PICTURES = 'Draws the pictures of + › Create › Image or photo. Needs an OpenAI key.';
// Without an OpenAI key, the way to add one. With one, the image models of that account, which are asked for once per
// key: asked: { key (a hash of it), error }, and what went wrong stays under the select, in the words of + › Create ›
// Image model (chat/api.js explain, without its Retry), never OpenAI's own text, which can hold a piece of the key, nor
// the browser's 'Failed to fetch'; an account whose list has no image model says so.
let asked = null;
function fillPictures(box) {
  box.textContent = '';
  if (!ready('openai')) { box.appendChild(settingRow({ name: 'Image model', desc: PICTURES, control: { label: 'Add OpenAI key', id: 'picKey', run: () => openKeyFor('openai') } }).row); return; }
  const known = Array.isArray(S.imageModels) && S.imageModels.length > 0, ids = known ? S.imageModels : S.imageModel ? [S.imageModel] : [];
  const pick = selectEl({ id: 'picModel', value: S.imageModel || '', options: ids.length ? ids : [['', 'Automatic']], onChange: v => saveSetting(MODEL, v) });
  const { row, status } = settingRow({ name: 'Image model', desc: PICTURES, control: pick, status: 'picStatus' });
  box.appendChild(row);
  if (known) return;
  const key = strHash(String(keyOf('openai') || ''));
  if (asked && asked.key === key) { if (asked.error) setStatus(status, 'warn', asked.error); return; }
  const now = asked = { key, error: '' };
  imageModel(true).then(() => refreshPart('setPictures'), e => {
    now.error = e && e.message === NO_IMAGE_MODEL ? e.message : withoutRetry(explain(e, 'openai', 'picture'));
    const st = $('picStatus'); if (st && asked === now) setStatus(st, 'warn', now.error);
  });
}
// Its part of Settings (Tools › Pictures: the image model).
export const picturesSettings = { box: 'setPictures', holds: ['picModel', 'picKey'], fill: fillPictures };
