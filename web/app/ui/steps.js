// The steps of a reply (thinking, searching, commands): how they are drawn, what the user opened, and the live timer.
import { I } from '../core/icons.js';
import { el } from '../core/dom.js';
import { reasoningOf } from '../core/chats.js';
import { sandboxAskEl } from '../sandbox/tool.js';

export const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
export function stepsEl(m, live) {
  const old = reasoningOf(m), steps = m.steps && m.steps.length ? m.steps : old ? [{ t: 'think', text: old, done: true }] : [];
  if (!steps.length) { const d = el('div'); d.hidden = true; return d; }
  const box = el('details', 'steps'), ui = uiOf(m); keepOpen(box, ui, !!live);
  const nT = steps.filter(x => x.t === 'think').length, nS = steps.filter(x => x.t === 'search').length, nC = steps.filter(x => x.t === 'tool').length;
  const rt = steps.find(x => x.t === 'route');
  const ag = steps.filter(x => x.t === 'agent'), nAg = new Set(ag.map(x => x.who)).size, nR = ag.reduce((n, x) => Math.max(n, x.round || 0), 0);
  const parts = [nAg ? `${nAg} agents discussed${nR > 1 ? ` in ${nR} rounds` : ''}` : '', rt && rt.done && !nAg ? rt.label : '', nS ? `Searched the web${nS > 1 ? ` ${nS} times` : ''}` : '', nC ? `Used ${nC} tool${nC > 1 ? 's' : ''}` : '', steps.some(x => x.t === 'cmd') ? `Ran ${steps.filter(x => x.t === 'cmd').length} command${steps.filter(x => x.t === 'cmd').length > 1 ? 's' : ''}` : '', nT ? (nS || nC ? 'thought it through' : 'Thought it through') : ''].filter(Boolean);
  const head = el('summary', 'steps-head'); const hl = el('span', 'step-label'); hl.textContent = live ? liveLabel(steps) : parts.map((x, i) => i ? x[0].toLowerCase() + x.slice(1) : x).join(', ');
  if (live) { if (!ui.t0) ui.t0 = Date.now(); hl.dataset.t0 = ui.t0; hl.dataset.base = hl.textContent; hl.classList.add('is-timed'); hl.textContent += ' ' + clock(Date.now() - ui.t0); }
  if (live) head.insertAdjacentHTML('beforeend', '<span class="live-dot"></span>'); head.appendChild(hl); head.insertAdjacentHTML('beforeend', I.chev.replace('<svg', '<svg class="chev"'));
  box.appendChild(head);
  steps.forEach((st, i) => {
    const isLive = live && !st.done && i === steps.length - 1;
    let label = '', sub = '', body = null;
    if (st.t === 'route') { label = st.label; sub = st.reason || ''; }
    else if (st.t === 'think') {
      const txt = (st.text || '').trim(); label = (txt.split('\n').find(l => l.trim()) || 'Thinking').replace(/[*_#`>]/g, '').trim();
      if (label.length > 96) label = label.slice(0, 95).replace(/\s+\S*$/, '') + '…';
      if (txt.length > label.length + 2) { body = el('div', 'step-body'); body.textContent = txt; }
    } else if (st.t === 'search') {
      label = st.done || !isLive ? 'Searched the web' : 'Searching the web'; sub = st.query || '';
      if (st.error) sub = st.error === 'max_uses_exceeded' ? 'search limit reached' : `search failed (${st.error})`;
      if (st.results && st.results.length) { body = el('div', 'step-body'); st.results.slice(0, 12).forEach(r => { if (!/^https?:/i.test(r.url)) return; const a = el('a'); a.href = r.url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = r.title; const h = el('span'); h.textContent = hostOf(r.url); a.appendChild(h); body.appendChild(a); }); }
    } else if (st.t === 'cmd') {
      const asking = !!st.ask && !!live && !st.done, waiting = !!st.wait && !st.done && !!live;
      label = asking ? 'Wants to run a command' : waiting ? 'Setting up the environment' : st.skipped || (st.ask && !st.done) ? 'Command not run' : st.done || !isLive ? (st.error ? 'Command failed' : 'Ran a command') : 'Running a command'; sub = (st.command || '').split('\n')[0].slice(0, 90);
      body = el('div', 'step-body cmd-body');
      const pin = el('pre', 'cmd-in'); pin.textContent = '$ ' + (st.command || ''); body.appendChild(pin);
      if (asking) { body.appendChild(sandboxAskEl(st)); box.open = true; }
      if (waiting) { const pw = el('pre'); pw.textContent = st.wait; body.appendChild(pw); }
      if (st.output) { const po = el('pre'); po.textContent = st.output; body.appendChild(po); }
      if (st.done) { const ex = el('span', 'cmd-exit' + (st.exit || st.error ? ' is-bad' : '')); ex.textContent = st.skipped ? 'You chose not to run this command' : st.error ? st.error : `exit code ${st.exit}${st.timedOut ? ' (stopped: took too long)' : ''}${st.ms != null ? ` · ${(st.ms / 1000).toFixed(1)} s` : ''}`; body.appendChild(ex); }
      if (st.done && st.note) { const nt = el('span', 'cmd-note'); nt.textContent = st.note; body.appendChild(nt); }
    } else if (st.t === 'agent') {
      label = st.label; sub = st.reason || '';
      if (st.text) { body = el('div', 'step-body'); body.textContent = st.text; }
    } else {
      label = `${st.done || !isLive ? 'Used' : 'Using'} ${st.server ? st.server + ': ' : ''}${st.name}`; if (st.error) sub = 'returned an error';
      if (st.input || st.output) { body = el('div', 'step-body'); if (st.input) { body.insertAdjacentHTML('beforeend', '<h5>Sent</h5>'); const p1 = el('pre'); p1.textContent = st.input; body.appendChild(p1); } if (st.output) { body.insertAdjacentHTML('beforeend', '<h5>Received</h5>'); const p2 = el('pre'); p2.textContent = st.output; body.appendChild(p2); } }
    }
    const wrap = el(body ? 'details' : 'div', 'step' + (isLive ? ' is-live' : '')), row = el(body ? 'summary' : 'div', 'step-row');
    if (isLive) row.insertAdjacentHTML('beforeend', '<span class="live-dot"></span>');
    const l = el('span', 'step-label'); l.textContent = label; row.appendChild(l);
    if (sub) { const sp = el('span', 'step-sub'); sp.textContent = sub; row.appendChild(sp); }
    if (body) row.insertAdjacentHTML('beforeend', I.chev.replace('<svg', '<svg class="chev"'));
    if (body) { const su = uiOf(st); keepOpen(wrap, su, false); keepScroll(body, su, isLive); if (st.t === 'cmd' && st.ask && live && !st.done) wrap.open = true; }   // a question to the user is never folded away
    wrap.appendChild(row); if (body) wrap.appendChild(body); box.appendChild(wrap);
  });
  return box;
}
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
function liveLabel(steps) {
  const last = steps[steps.length - 1] || {};
  if (steps.some(x => x.t === 'cmd' && x.ask && !x.done)) return 'Waiting for your OK…';
  if (steps.some(x => x.t === 'cmd' && x.wait && !x.done)) return 'Setting up the environment…';
  return last.t === 'think' && !last.done ? 'Thinking…' : last.t === 'search' && !last.done ? 'Searching the web…' : last.t === 'agent' ? 'Agents discussing…' : last.t === 'tool' && !last.done ? 'Using a tool…' : last.t === 'cmd' && !last.done ? 'Running a command…' : 'Working…';
}
setInterval(() => document.querySelectorAll('.steps-head .is-timed').forEach(h => { if (h.isConnected) h.textContent = h.dataset.base + ' ' + clock(Date.now() - +h.dataset.t0); }), 1000);
