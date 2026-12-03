// The steps of a reply (thinking, searching, commands): how they are drawn, what the user opened, and the live timer.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { reasoningOf } from '../core/chats.js';

export const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

// The sandbox asks before some commands run. What draws that question under the command (st => element) is handed
// over by main.js, so that this module need not know the sandbox.
let commandAsk = null;
export function setCommandAsk(fn) { commandAsk = fn; }

/* ---- the kinds of step ---- */
const textBody = text => { const b = el('div', 'step-body'); b.textContent = text; return b; };
const pre = (text, cls) => { const p = el('pre', cls); p.textContent = text; return p; };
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
function drawCommand(st, { live, isLive }) {
  const asking = !!st.ask && !!live && !st.done, waiting = !!st.wait && !st.done && !!live;
  const label = asking ? 'Wants to run a command' : waiting ? 'Setting up the environment' : st.skipped || (st.ask && !st.done) ? 'Command not run' : st.done || !isLive ? (st.error ? 'Command failed' : 'Ran a command') : 'Running a command';
  const body = el('div', 'step-body cmd-body');
  body.appendChild(pre('$ ' + (st.command || ''), 'cmd-in'));
  if (asking && commandAsk) body.appendChild(commandAsk(st));
  if (waiting) body.appendChild(pre(st.wait));
  if (st.output) body.appendChild(pre(st.output));
  if (st.done) { const ex = el('span', 'cmd-exit' + (st.exit || st.error ? ' is-bad' : '')); ex.textContent = st.skipped ? 'You chose not to run this command' : st.error ? st.error : `exit code ${st.exit}${st.timedOut ? ' (stopped: took too long)' : ''}${st.ms != null ? ` · ${(st.ms / 1000).toFixed(1)} s` : ''}`; body.appendChild(ex); }
  if (st.done && st.note) { const nt = el('span', 'cmd-note'); nt.textContent = st.note; body.appendChild(nt); }
  return { label, sub: (st.command || '').split('\n')[0].slice(0, 90), body, asks: asking };
}
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const roundsOf = agents => agents.reduce((n, x) => Math.max(n, x.round || 0), 0);
// What each kind of step shows. To add a kind of step, add a line here; nothing below this table names a kind.
//   draw(st, { live, isLive })   one step: the label of its row, the smaller text after it (sub), what is folded
//                                under it (body), and asks: true when it waits for an answer of the user
//   sum(mine, all)               its part of the line above the steps of a finished reply; mine are its own steps
//   live(st)                     that line while the reply is written and st is the last step
//   hold(mine)                   that line as long as one of its steps keeps the whole reply waiting
// The parts of the summary come in the order of this table.
const KINDS = [
  { t: 'agent', draw: st => ({ label: st.label, sub: st.reason || '', body: st.text ? textBody(st.text) : null }), live: () => 'Agents discussing…',
    sum: mine => `${new Set(mine.map(x => x.who)).size} agents discussed${roundsOf(mine) > 1 ? ` in ${roundsOf(mine)} rounds` : ''}` },
  { t: 'route', draw: st => ({ label: st.label, sub: st.reason || '' }),
    sum: (mine, all) => mine[0].done && !all.some(x => x.t === 'agent') ? mine[0].label : '' },      // which model was chosen says little once agents discussed
  { t: 'search', draw: drawSearch, live: st => st.done ? '' : 'Searching the web…', sum: mine => `Searched the web${mine.length > 1 ? ` ${mine.length} times` : ''}` },
  { t: 'tool', draw: drawTool, live: st => st.done ? '' : 'Using a tool…', sum: mine => `Used ${plural(mine.length, 'tool')}` },
  { t: 'cmd', draw: drawCommand, live: st => st.done ? '' : 'Running a command…', sum: mine => `Ran ${plural(mine.length, 'command')}`,
    hold: mine => mine.some(x => x.ask && !x.done) ? 'Waiting for your OK…' : mine.some(x => x.wait && !x.done) ? 'Setting up the environment…' : '' },
  { t: 'think', draw: drawThink, live: st => st.done ? '' : 'Thinking…', sum: () => 'Thought it through' },
];
const kindOf = st => KINDS.find(k => k.t === st.t);
const TOOL = KINDS.find(k => k.t === 'tool');       // a step of a kind this table does not know is shown the way a tool is

/* ---- the line above the steps ---- */
const stepsOfKind = (steps, k) => steps.filter(x => x.t === k.t);
// A finished reply: what was done, in a few words, with a capital for the first part only.
function summary(steps) {
  const parts = KINDS.map(k => { const mine = stepsOfKind(steps, k); return mine.length ? k.sum(mine, steps) : ''; }).filter(Boolean);
  return parts.map((x, i) => i ? x[0].toLowerCase() + x.slice(1) : x).join(', ');
}
// A reply in the making: what it waits for, or else what its last step is doing.
function liveLabel(steps) {
  for (const k of KINDS) { const held = k.hold && k.hold(stepsOfKind(steps, k)); if (held) return held; }
  const last = steps[steps.length - 1], kind = kindOf(last);
  return (kind && kind.live && kind.live(last)) || 'Working…';
}
function headEl(steps, live, ui) {
  const head = el('summary', 'steps-head'); const hl = el('span', 'step-label'); hl.textContent = live ? liveLabel(steps) : summary(steps);
  if (live) { if (!ui.t0) ui.t0 = Date.now(); hl.dataset.t0 = ui.t0; hl.dataset.base = hl.textContent; hl.classList.add('is-timed'); hl.textContent += ' ' + clock(Date.now() - ui.t0); }
  if (live) head.insertAdjacentHTML('beforeend', '<span class="live-dot"></span>'); head.appendChild(hl); head.insertAdjacentHTML('beforeend', I.chev.replace('<svg', '<svg class="chev"'));
  return head;
}

/* ---- the box with the steps ---- */
// One row; with a body it can be opened. shown is what the kind of the step gave: { label, sub, body, asks }.
function stepEl(st, shown, isLive) {
  const { label, sub, body, asks } = shown;
  const wrap = el(body ? 'details' : 'div', 'step' + (isLive ? ' is-live' : '')), row = el(body ? 'summary' : 'div', 'step-row');
  if (isLive) row.insertAdjacentHTML('beforeend', '<span class="live-dot"></span>');
  const l = el('span', 'step-label'); l.textContent = label; row.appendChild(l);
  if (sub) { const sp = el('span', 'step-sub'); sp.textContent = sub; row.appendChild(sp); }
  if (body) row.insertAdjacentHTML('beforeend', I.chev.replace('<svg', '<svg class="chev"'));
  if (body) { const su = uiOf(st); keepOpen(wrap, su, false); keepScroll(body, su, isLive); if (asks) wrap.open = true; }   // a question to the user is never folded away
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
    const isLive = live && !st.done && i === steps.length - 1;
    const shown = (kindOf(st) || TOOL).draw(st, { live, isLive });
    if (shown.asks) box.open = true;
    box.appendChild(stepEl(st, shown, isLive));
  });
  return box;
}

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
setInterval(() => document.querySelectorAll('.steps-head .is-timed').forEach(h => { if (h.isConnected) h.textContent = h.dataset.base + ' ' + clock(Date.now() - +h.dataset.t0); }), 1000);
