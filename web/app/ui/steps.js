// The steps of a reply (thinking, searching, commands, agents that discuss): how they are drawn, what the user opened,
// and the live timer. What the line above them says, and every other word in the box, is in ui/step-lines.js.
import { I } from '../core/icons.js';
import { $, el, isSmall } from '../core/dom.js';
import { app } from '../core/app.js';
import { on } from '../core/events.js';
import { reasoningOf } from '../core/chats.js';
import { filesWorking, holding, liveLabel, rowWords, screenWorking, STOP_WORDS, summary } from './step-lines.js';

export const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

// The sandbox asks before some commands run. What draws that question under the command (st => element) is handed
// over by main.js, so that this module need not know the sandbox.
let commandAsk = null;
export function setCommandAsk(fn) { commandAsk = fn; }
// What a command that is done can offer under its note (st => element or null), such as Allow <host> for a host the
// network list refused: handed over by main.js as well.
let commandMore = null;
export function setCommandMore(fn) { commandMore = fn; }
// A step of the route can have more under it: what was remembered, with Undo, or what a reply that read other content
// wants remembered, with Remember (features/memory.js). What draws that (st => { body, asks } or null) is handed over
// by that module, so that this one need not know memory.
let routePart = null;
export function setRoutePart(fn) { routePart = fn; }

/* ---- the kinds of step ---- */
const textBody = text => { const b = el('div', 'step-body'); b.textContent = text; return b; };
const pre = (text, cls) => { const p = el('pre', cls); p.textContent = text; return p; };
// A command as the person reads it: each character that is hard to see, or that turns the text after it around (control
// characters but newline and tab, bidi controls, zero-width characters and joiners, every space but the plain one, …),
// is shown as ⟦U+XXXX⟧, as the device clients show one (clients/protocol/PROTOCOL.md, Showing): what the person approves
// is what runs. hardToSee counts them, for the line of the question that says so (sandbox/tool.js sandboxAskEl).
const HARD = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\p{Zs}\u034f\u115f\u1160\u180b-\u180f\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]/gu;
const plainChar = c => c === '\n' || c === '\t' || c === ' ';
export const commandAsShown = t => String(t || '').replace(HARD, c => plainChar(c) ? c : `⟦U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}⟧`);
export const hardToSee = t => (String(t || '').match(HARD) || []).filter(c => !plainChar(c)).length;
function drawThink(st) {
  const txt = (st.text || '').trim(); let label = (txt.split('\n').find(l => l.trim()) || 'Thinking').replace(/[*_#`>]/g, '').trim();
  if (label.length > 96) label = label.slice(0, 95).replace(/\s+\S*$/, '') + '…';
  return { label, body: txt.length > label.length + 2 ? textBody(txt) : null };
}
function drawSearch(st, { isLive }) {
  let sub = st.query || '', body = null;
  if (st.error) sub = st.error === 'max_uses_exceeded' ? 'search limit reached' : `search failed (${st.error})`;
  if (st.results && st.results.length) { body = el('div', 'step-body'); st.results.slice(0, 12).forEach(r => { if (!/^https?:/i.test(r.url)) return; const a = el('a'); a.href = r.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = r.title; const h = el('span'); h.textContent = hostOf(r.url); a.appendChild(h); body.appendChild(a); }); }
  return { label: st.done || !isLive ? 'Searched the web' : 'Searching the web', sub, body };
}
function drawTool(st, { isLive }) {
  let body = null;
  if (st.input || st.output) { body = el('div', 'step-body'); if (st.input) { body.insertAdjacentHTML('beforeend', '<h5>Sent</h5>'); body.appendChild(pre(st.input)); } if (st.output) { body.insertAdjacentHTML('beforeend', '<h5>Received</h5>'); body.appendChild(pre(st.output)); } }
  return { label: `${st.done || !isLive ? 'Used' : 'Using'} ${st.server ? st.server + ': ' : ''}${st.name}`, sub: st.error ? 'returned an error' : '', body };
}
// A command that ended without an exit code did not run to its end: it never ran (the reply was stopped while Sleutel
// asked, it ended with an error first, or the command was past the limit of rounds), or the reply was stopped while a
// request that could start it was on its way to the sandbox (sandbox/tool.js marks it stopped): it may have run in part.
// One whose answer was lost on its way back (marked lost) may have run, in part or to its end, and says so.
// With several computers in play the step names its computer (computerName, sandbox/tool.js); a command that waits for
// an earlier one of its computer in the same round (queued) says so while the reply is written.
function drawCommand(st, { live, isLive, stopped, failed }) {
  const asking = !!st.ask && !!live && !st.done, waiting = !!st.wait && !st.done && !!live, queued = !!st.queued && !st.done && !!live;
  const unfinished = !!st.done && !st.skipped && !st.error && st.exit == null, on = st.computerName ? ` on “${st.computerName}”` : '';
  // A command on a paired device can say more than a sandbox's (sandbox/tool.js: Waiting for your OK on “Laptop”, Not
  // allowed on “Laptop”): its own label, while the reply is written or once the step is done.
  const label = st.label && (st.done || live) ? st.label : asking ? 'Wants to run a command' + on : waiting ? (on ? `Setting up “${st.computerName}”` : 'Setting up the environment') : queued ? 'Waiting to run a command' + on
    : st.done && st.lost ? 'Command may have run' + on
    : st.skipped || (st.ask && !st.done) || (unfinished && !st.stopped) ? 'Command not run' + on
      : unfinished ? 'Command stopped' + on : st.done || !isLive ? (st.error ? 'Command failed' : 'Ran a command') + on : 'Running a command' + on;
  const body = el('div', 'step-body cmd-body');
  const shown = commandAsShown(st.command);
  body.appendChild(pre('$ ' + shown, 'cmd-in'));
  if (asking && commandAsk) body.appendChild(commandAsk(st));
  if (waiting) body.appendChild(pre(st.wait));
  if (st.output) body.appendChild(pre(st.output));
  if (st.done) {
    const ex = el('span', 'cmd-exit' + (st.exit || st.error ? ' is-bad' : ''));
    // A note the person wrote with Skip and say why… (sandbox/tool.js skipAnswer) is shown as they wrote it.
    ex.textContent = st.skipped ? (typeof st.skipNote === 'string' && st.skipNote ? `You chose not to run this command and wrote: “${st.skipNote}”` : 'You chose not to run this command') : st.error ? st.error
      : unfinished ? (st.stopped ? 'Stopped: the reply was stopped before it ended, so it may have run in part' : stopped ? 'Not run: the reply was stopped first' : failed ? 'Not run: the reply ended with an error first' : 'Not run')
      : `exit code ${st.exit}${st.timedOut ? ' (stopped: took too long)' : ''}${st.ms != null ? ` · ${(st.ms / 1000).toFixed(1)} s` : ''}`;
    body.appendChild(ex);
  }
  if (st.done && st.note) { const nt = el('span', 'cmd-note'); nt.textContent = st.note; body.appendChild(nt); }
  const more = st.done && commandMore ? commandMore(st) : null;
  if (more) body.appendChild(more);
  // The row shows the first line that is not blank: a command that starts with empty lines would show nothing there.
  return { label, sub: (shown.split('\n').find(l => l.trim()) || '').slice(0, 90), body, asks: asking };
}
// An action on the screen of a paired device (sandbox/tool.js onScreen; design device-control 1.7): what was done, with the
// device's name, and the line under it (where, how many characters were typed: never the text). A screenshot shows its
// picture while this page holds it in memory (uiOf(st).picture, a blob: address, never stored; uiOf(st).size, its pixels),
// with a note that it is not kept; after a
// reload, or in another browser, the label says so instead. Under the privacy mask a screenshot waits for Send under its
// step (the question of commandAsk, sandbox/tool.js), as a command waits for Run. Its row is not one of a discussion: a
// screen has no Stop of its own beside the line above the steps (the send button stops it, as any reply).
function drawScreen(st, { live }) {
  const asking = !!st.ask && !!live && !st.done, u = uiOf(st), pic = typeof u.picture === 'string' ? u.picture : '';
  const px = Array.isArray(st.px) && st.px.length === 2 && st.px.every(Number.isInteger) ? st.px : null, where = st.computerName ? `“${st.computerName}”` : 'the device';
  // A step stopped once the device had it says so (design 1.10), whatever it said while it worked. One that the reply
  // ended while it still worked or waited (the page's question, the mask's Send, the device's question before it had the
  // job) did nothing there: it says Not done, not what it would have done. send.js marks every step done when the reply
  // ends, so the label of one still at work tells it apart.
  const working = screenWorking(st);
  // One whose answer was lost on the way back (lost, also stopped: it may have been done) keeps its own label.
  let label = st.stopped && !st.lost ? `Stopped on ${where}` : st.done && !working ? st.label || `Used the screen of ${where}` : live && !st.done ? st.label || `Using the screen of ${where}` : `Not done on ${where}`;
  if (st.done && px && !st.error && !pic) label += ` (${px[0]}×${px[1]}); the picture was not kept.`;
  const body = el('div', 'step-body screen-body');
  if (pic) {
    const fig = el('figure', 'screen-shot'), img = el('img'), note = el('figcaption', 'screen-note');
    // The picture's box has its size before the picture is decoded (the CSS keeps it within the step at its aspect), so
    // that what is under it, a question about it, does not move down once it shows.
    if (Array.isArray(u.size) && u.size.every(n => Number.isInteger(n) && n > 0)) { img.width = u.size[0]; img.height = u.size[1]; }
    img.src = pic; img.alt = `Screenshot of ${where}${px ? `, ${px[0]}×${px[1]}` : ''}`; img.decoding = 'async';
    note.textContent = 'Not kept: this picture is not saved in the chat.';
    fig.append(img, note); body.appendChild(fig);
  }
  if (asking && commandAsk) body.appendChild(commandAsk(st));
  if (st.done && st.error) { const ex = el('span', 'cmd-exit is-bad'); ex.textContent = st.error; body.appendChild(ex); }
  if (st.done && st.note) { const nt = el('span', 'cmd-note'); nt.textContent = st.note; body.appendChild(nt); }
  return { label, sub: st.sub || '', body: body.childNodes.length ? body : null, asks: asking, cls: 'is-screen' };
}
// A file of a paired device (sandbox/tool.js onFiles; design device-control P11): what was done with which file, on which
// device, and the line under it where it is; what came back (a listing, as much of a file's text as the chat keeps) is
// folded under it, with a refusal's words or a note. The page's question of a turn waits under its first file, as under
// a screen action. One the reply ended while it still worked or waited did nothing there: it says Not done.
function drawFiles(st, { live }) {
  const asking = !!st.ask && !!live && !st.done, where = st.computerName ? `“${st.computerName}”` : 'the device';
  const label = st.stopped && !st.lost ? `Stopped on ${where}` : st.done && !filesWorking(st) ? st.label || `Not done on ${where}` : live && !st.done ? st.label || `Using the files of ${where}` : `Not done on ${where}`;
  const body = el('div', 'step-body cmd-body');
  if (st.output) body.appendChild(pre(st.output));
  if (asking && commandAsk) body.appendChild(commandAsk(st));
  if (st.done && st.error) { const ex = el('span', 'cmd-exit is-bad'); ex.textContent = st.error; body.appendChild(ex); }
  if (st.done && st.note) { const nt = el('span', 'cmd-note'); nt.textContent = st.note; body.appendChild(nt); }
  return { label, sub: st.sub || '', body: body.childNodes.length ? body : null, asks: asking, cls: 'is-files' };
}
// One agent of a discussion: its colour, its name, its model and where that runs, and how far it is, under a heading
// per round when there are more rounds. An agent step of a reply from before steps knew all that is drawn as it was.
const agentsOf = (steps, round) => steps.filter(x => x.t === 'agent' && typeof x.idx === 'number' && x.round === round);
function drawAgent(st, { isLive, steps }) {
  if (typeof st.idx !== 'number') return { label: st.label, sub: st.reason || '', body: st.text ? textBody(st.text) : null };
  const w = rowWords('agent'), state = isLive ? 'answering' : st.failed ? 'failed' : st.text ? 'answered' : 'stopped', here = agentsOf(steps, st.round);
  return { label: st.who, sub: `${st.model} · ${st.place}`, dot: st.idx, state, says: w[state],
    body: st.text ? textBody(st.text) : st.failed ? textBody(w.note(st)) : null, head: st.rounds > 1 && here[0] === st ? w.round(st.round, here) : '' };
}
// The model that writes the final answer once the agents are done. While a step holds the reply up (a command that
// waits for an OK) it waits too, as the line above the steps says.
function drawFinal(st, { isLive, stopped, steps }) {
  const w = rowWords('agent-final'), state = isLive ? (holding(steps) ? 'waiting' : 'writing') : stopped ? 'stopped' : '';
  return { label: w.label, sub: `${st.model} · ${st.place}`, state, says: state ? w[state] : '' };
}
// How each kind of step is drawn. To add a kind of step, add a line here (and one in ui/step-lines.js, for what the
// line above the steps says about it); nothing below this table names a kind.
//   draw(st, how)   one step as { label, sub, body, asks, dot, state, says, head, cls }: the label of its row, the smaller
//                   text after it, what is folded under it, true when it waits for an answer of the user, the colour
//                   of its agent (1 to 5), its state ('answering', 'failed', …) and the words for it, a heading above
//                   its row, and a class of its kind. What a kind leaves out is nothing to show: '', null and false. how is { live,
//                   isLive, steps, stopped, failed }: the reply is in the making, this step is at work, all the steps
//                   of the reply, the reply was stopped, and it ended with an error.
//   parallel        its steps work at the same time: each one that is not done is at work, not only the last step
//   stop            while one of its steps is at work, Stop stands beside the line above the steps
const KINDS = [
  { t: 'agent', parallel: true, stop: true, draw: drawAgent },
  { t: 'agent-final', parallel: true, stop: true, draw: drawFinal },
  { t: 'route', draw: st => ({ label: st.label, sub: st.reason || '', state: st.stopped ? 'stopped' : '', says: st.stopped ? rowWords('route').stopped : '',     // a step that was at work when the reply was stopped says so
    ...(routePart && routePart(st)) }) },
  { t: 'search', draw: drawSearch },
  { t: 'tool', draw: drawTool },
  { t: 'cmd', parallel: true, draw: drawCommand },          // commands on several computers run at once
  { t: 'screen', parallel: true, draw: drawScreen },        // the actions of one turn on the screen of a paired device
  { t: 'files', parallel: true, draw: drawFiles },          // the files of one turn on a paired device
  { t: 'think', draw: drawThink },
];
const TOOL = KINDS.find(k => k.t === 'tool');
const kindOf = st => KINDS.find(k => k.t === st.t) || TOOL;       // a step of a kind this table does not know is shown the way a tool is
const shownOf = (st, how) => ({ sub: '', body: null, asks: false, dot: 0, state: '', says: '', head: '', cls: '', ...kindOf(st).draw(st, how) });

/* ---- the line above the steps ---- */
// The line is a summary, which folds the box: it holds only the words and the clock. A discussion's line is named by its
// words alone, not by its clock; its Stop is a button of its own beside it (stepsEl).
function headEl(steps, live, ui) {
  const head = el('summary', 'steps-head'), hl = el('span', 'step-label'), words = live ? liveLabel(steps) : summary(steps); hl.textContent = words;
  // The clock has a span of its own, so that only its figures keep their width as it counts, not the commas of the words.
  // It is for the eyes: read out, it would be a new number every second.
  if (live) {
    if (!ui.t0) ui.t0 = Date.now();
    const t = el('span', 'is-timed'); t.dataset.t0 = ui.t0; t.dataset.base = ''; t.setAttribute('aria-hidden', 'true');
    t.textContent = ' ' + clock(Date.now() - ui.t0); hl.appendChild(t);
  }
  if (live) head.insertAdjacentHTML('beforeend', '<span class="live-dot"></span>'); head.appendChild(hl); head.insertAdjacentHTML('beforeend', I.chev.replace('<svg', '<svg class="chev"'));
  if (steps.some(st => kindOf(st).stop)) { head.classList.add('is-discussion'); head.setAttribute('aria-label', words); }
  return head;
}
// Stop, beside the line above the steps of a discussion: what the send button does in its Stop mode (and Esc). The box
// is drawn anew with every word of the reply, so a reply has one Stop, which moves into each new wrapper and keeps the
// focus it had. A browser drops a click whose button was taken away between press and release, so Stop acts on the
// press: a mouse button going down, Enter or Space. A tap, and what a screen reader does, still come as a click. It lies
// over the line, which folds the box on a click, so nothing goes further than Stop.
function stopEl(ui) {
  const had = !!ui.stop && ui.stop === document.activeElement;
  const b = ui.stop || (ui.stop = makeStop());
  if (had) queueMicrotask(() => { if (b.isConnected && document.activeElement !== b) b.focus({ preventScroll: true }); });
  return b;
}
function makeStop() {
  const b = el('button', 'btn-link step-stop'); b.type = 'button'; b.title = STOP_WORDS.title; b.textContent = STOP_WORDS.label;
  const stop = (e, keys) => {
    e.preventDefault(); e.stopPropagation();
    const send = $('send'); if (!send || !app.streaming) return;
    if (document.activeElement === b) afterStop(keys);
    send.click();
  };
  // The mouse does not move the focus here: it stays where the person was typing.
  b.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' && e.button === 0) stop(e); });
  b.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && !e.isComposing) { if (e.repeat) e.preventDefault(); else stop(e, true); } });
  b.addEventListener('click', e => stop(e));
  // Stop that still has the focus when the reply ends on its own goes with the line: the focus goes to the message box
  // then too, as after a press of Stop. Once per reply.
  b.addEventListener('focus', () => { if (!b.dataset.watch) { b.dataset.watch = '1'; afterStop(b.matches(':focus-visible')); } });
  return b;
}
// Stop had the focus, and goes once the reply has stopped. The focus then goes to the message box, not to the top of
// the page: after a key always, as there is a keyboard; after a tap or a click only on a wide screen, so that the
// keyboard of a phone stays down.
function afterStop(keys) {
  const off = on('reply-done', () => {
    off();
    requestAnimationFrame(() => {
      const a = document.activeElement, box = $('input');
      if ((!a || a === document.body) && (keys || !isSmall()) && box) box.focus({ preventScroll: true });
    });
  });
}

/* ---- the box with the steps ---- */
// One row; with a body it can be opened. shown is what the kind of the step gave: { label, sub, body, asks, dot,
// state, says }. A row with words for its state carries its live dot there, after the name and the model.
function stepEl(st, shown, isLive) {
  const { label, sub, body, asks, dot, state, says, cls } = shown;
  const wrap = el(body ? 'details' : 'div', 'step' + (isLive ? ' is-live' : '') + (dot ? ' is-agent' : '') + (state === 'failed' ? ' is-bad' : '') + (cls ? ' ' + cls : ''));
  if (state) wrap.dataset.state = state;
  const row = el(body ? 'summary' : 'div', 'step-row');
  if (isLive && !says) row.insertAdjacentHTML('beforeend', '<span class="live-dot"></span>');
  if (dot) { const d = el('span', 'agent-dot'); d.dataset.i = String(dot); row.appendChild(d); }
  const l = el('span', 'step-label'); l.textContent = label; row.appendChild(l);
  if (sub) { const sp = el('span', 'step-sub'); sp.textContent = sub; row.appendChild(sp); }
  if (says) { const s = el('span', 'step-state'); if (isLive) s.insertAdjacentHTML('beforeend', '<span class="live-dot"></span>'); s.append(says); row.appendChild(s); }
  if (body) row.insertAdjacentHTML('beforeend', I.chev.replace('<svg', '<svg class="chev"'));
  // A question to the user is never folded away, and shows from its top: the start of a long command stands next to Run,
  // not its end, so the body is neither cut short nor scrolled to its end while it asks (index.html .is-asking).
  if (body) { const su = uiOf(st); keepOpen(wrap, su, false); keepScroll(body, su, isLive && !asks); if (asks) { wrap.open = true; body.classList.add('is-asking'); } }
  wrap.appendChild(row); if (body) wrap.appendChild(body);
  return wrap;
}
// The steps of message m; a reply from before there were steps has its thinking as one step.
function stepsOf(m) { const old = reasoningOf(m); return m.steps && m.steps.length ? m.steps : old ? [{ t: 'think', text: old, done: true }] : []; }
export function stepsEl(m, live) {
  const steps = stepsOf(m);
  if (!steps.length) { const d = el('div'); d.hidden = true; return d; }
  const box = el('details', 'steps'), ui = uiOf(m); keepOpen(box, ui, !!live);
  box.appendChild(headEl(steps, live, ui));
  steps.forEach((st, i) => {
    const isLive = live && !st.done && (!!kindOf(st).parallel || i === steps.length - 1);
    const shown = shownOf(st, { live, isLive, steps, stopped: !!m.stopped, failed: !!m.error });
    if (shown.asks) box.open = true;
    if (shown.head) { const h = el('div', 'step-round'); h.textContent = shown.head; box.appendChild(h); }
    box.appendChild(stepEl(st, shown, isLive));
  });
  if (!steps.some(st => kindOf(st).stop)) return box;
  news(m, steps, live);
  // A discussion: the box in a wrapper, with Stop before it while one of its agents is at work. Stop is drawn in the line
  // above the steps (CSS), and comes just before that line for Tab and for a screen reader, whether the steps are open
  // or folded: not after the rows of the agents.
  const wrap = el('div', 'steps-wrap'); wrap.appendChild(box);
  if (live && steps.some(st => !st.done && kindOf(st).stop)) wrap.prepend(stopEl(ui));
  return wrap;
}
// While a reply is written its box is drawn again with every word (fresh), and only the lines that changed go into the
// box on the page (old): a row under the pointer stays there while it is clicked (a click whose row is taken away
// between press and release is lost), and stays open or closed as the person left it. The clock of the line above
// counts by itself, so it is not a change. The one Stop of a discussion moved into the fresh wrapper when that was drawn:
// it goes back beside the line it came from, and goes when it is no longer wanted. Gives what is on the page now.
export function updateSteps(old, fresh) {
  const wrapped = x => x.matches('div.steps-wrap'), boxOf = x => wrapped(x) ? x.querySelector(':scope > details.steps') : x;
  const o = boxOf(old), f = boxOf(fresh);
  if (wrapped(old) !== wrapped(fresh) || !o || !f || !o.matches('details.steps') || !f.matches('details.steps')) { old.replaceWith(fresh); return fresh; }
  o.open = f.open;
  const have = [...o.children], want = [...f.children];
  want.forEach((w, i) => { const h = have[i]; if (!h) o.appendChild(w); else if (!sameLine(h, w)) h.replaceWith(w); });
  have.slice(want.length).forEach(h => h.remove());
  if (wrapped(old)) {
    const stop = fresh.querySelector(':scope > .step-stop');
    if (stop) old.prepend(stop); else old.querySelectorAll(':scope > .step-stop').forEach(b => b.remove());
  }
  return old;
}
function sameLine(h, w) {
  if (!h.matches('summary.steps-head')) return h.isEqualNode(w);
  const bare = x => { const c = x.cloneNode(true); c.querySelectorAll('.is-timed').forEach(n => n.remove()); return c; };
  return bare(h).isEqualNode(bare(w));
}
// What a screen reader is told of a discussion: the words of the line above its steps, without the clock, each time
// they change, and once it is done what it came to. In #replyNews, a status line outside the thread (index.html), as
// the thread is drawn anew with every word of a reply. Only a discussion that was in the making in this page is told.
// When a final reply follows (the reply has text, and was neither stopped nor failed), what it came to is not told on its
// own: the end of the reply says it, in one line (chat/send.js replyNews: 'Reply finished after <it>: …', endedNews).
function news(m, steps, live) {
  const u = uiOf(m), line = $('replyNews'), words = live ? liveLabel(steps) : u.news ? summary(steps) : '';
  if (!line || !words || words === u.news) return;
  if (!live && !m.stopped && !m.error && (m.content || []).some(b => b && b.type === 'text' && String(b.text || '').trim())) { u.news = ''; u.ended = words; return; }
  u.news = live ? words : ''; line.textContent = words;
}
// What a discussion that was in the making in this page came to, for the end of its reply, once (news above).
export function endedNews(m) { const u = uiOf(m), words = u.ended || ''; delete u.ended; return words; }

/* ---- what the user opened, and the clock of a reply in the making ---- */
const UI = new WeakMap();
export const uiOf = o => { let u = UI.get(o); if (!u) UI.set(o, u = {}); return u; };
// Default: open while working, closed when done. Once the user opens or closes it, that choice stays.
function keepOpen(d, u, dflt) {
  const want = u.touched ? !!u.open : dflt; d.open = want;
  d.addEventListener('click', e => { const sm = e.target.closest('summary'); if (sm && sm.parentElement === d) { u.touched = true; u.open = !d.open; } });   // click comes before the toggle, so a re-render right after keeps it
}
function keepScroll(body, u, live) {
  body.addEventListener('scroll', () => { u.scroll = body.scrollTop; u.atEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 24; }, { passive: true });
  requestAnimationFrame(() => { if (!body.isConnected) return; body.scrollTop = live && u.atEnd !== false ? body.scrollHeight : (u.scroll || 0); });
}
export const clock = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
// Every second, the line above the steps of a reply in the making shows how long it has taken. main.js starts this
// once, so that loading the module does nothing by itself.
export function startStepClock() {
  setInterval(() => document.querySelectorAll('.steps-head .is-timed').forEach(h => { if (h.isConnected) h.textContent = h.dataset.base + ' ' + clock(Date.now() - +h.dataset.t0); }), 1000);
}
