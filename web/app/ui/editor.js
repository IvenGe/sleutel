// The editor dialog: a small form with a title, fields, and Save and Delete.
import { $, el } from '../core/dom.js';
import { pbtn } from './panel.js';

// A field is a line of text by default. Other kinds: type 'textarea' (mono: for scripts), 'select' (options: [value,
// label, unavailable]), 'checkbox', 'checks' (a row of checkboxes, options: [value, label]; its value is the list of
// the values ticked), or an input type such as 'number'. half: two fields share a row. show(values)
// decides whether a field is there, given what the other fields say now. Between the fields: type 'heading' starts
// a group, type 'note' is a line of explanation. actions: [label, fn(close)] are extra buttons under the fields.
export function openEditor({ title, fields, values = {}, saveLabel = 'Save', onSave, onDelete, actions, width = 500 }) {
  const d = $('editor'), body = $('edBody'); $('edTitle').textContent = title; $('edSave').textContent = saveLabel; body.textContent = '';
  d.style.width = `min(${width}px,calc(100vw - 32px))`;
  const plain = f => f.type === 'heading' || f.type === 'note';
  const all = () => { const v = {}; fields.forEach(f => { if (plain(f)) return; const n = $('ed-' + f.id); v[f.id] = f.type === 'checkbox' ? n.checked : f.type === 'checks' ? [...n.querySelectorAll('input:checked')].map(c => c.value) : n.value.trim(); }); return v; };
  let pair = null;
  fields.forEach(f => {
    if (plain(f)) { const t = el(f.type === 'heading' ? 'div' : 'p', f.type === 'heading' ? 'ed-sub' : 'pn-note'); t.id = 'edf-' + f.id; t.textContent = f.label; if (f.type === 'heading') { t.setAttribute('role', 'heading'); t.setAttribute('aria-level', '3'); } pair = null; body.appendChild(t); return; }
    const w = el('div', 'field'); w.id = 'edf-' + f.id;
    let inp;
    if (f.type === 'checkbox') {
      const l = el('label', 'checkline'); l.style.fontWeight = '400'; inp = el('input'); inp.type = 'checkbox'; inp.checked = !!values[f.id];
      l.append(inp, document.createTextNode(' ' + f.label)); w.appendChild(l);
    } else if (f.type === 'checks') {
      const lab = el('div', 'label'); lab.id = 'edl-' + f.id; lab.textContent = f.label;
      inp = el('div', 'seg'); inp.setAttribute('role', 'group'); inp.setAttribute('aria-labelledby', lab.id);
      f.options.forEach(([value, text]) => { const l = el('label', 'seg-btn'), c = el('input'); c.type = 'checkbox'; c.value = value; c.checked = (values[f.id] || []).includes(value); l.append(c, document.createTextNode(text)); inp.appendChild(l); });
      w.append(lab, inp);
    } else {
      const lab = el('label'); lab.textContent = f.label; lab.htmlFor = 'ed-' + f.id;
      if (f.type === 'select') {
        inp = el('select');
        f.options.forEach(([value, text, off]) => { const o = el('option'); o.value = value; o.textContent = text; o.disabled = !!off; inp.appendChild(o); });
        inp.value = values[f.id] != null && values[f.id] !== '' ? values[f.id] : f.options[0][0];
      } else {
        inp = el(f.type === 'textarea' ? 'textarea' : 'input', f.type === 'textarea' ? (f.mono ? 'code' : '') : 'input');
        if (f.type && f.type !== 'textarea') inp.type = f.type; if (f.type === 'textarea') inp.style.minHeight = (f.height || 130) + 'px';
        inp.placeholder = f.placeholder || ''; inp.value = values[f.id] != null ? values[f.id] : ''; inp.autocomplete = 'off'; inp.spellcheck = f.type === 'textarea' && !f.mono;
        Object.entries(f.attrs || {}).forEach(([k, x]) => inp.setAttribute(k, x));
      }
      w.append(lab, inp);
    }
    inp.id = 'ed-' + f.id;
    if (f.help) { const h = el('p', 'help'); h.textContent = f.help; w.appendChild(h); }
    if (f.half) { if (!pair || pair.children.length > 1) { pair = el('div', 'two'); body.appendChild(pair); } pair.appendChild(w); } else { pair = null; body.appendChild(w); }
  });
  const fit = () => { const v = all(); fields.forEach(f => { if (f.show) $('edf-' + f.id).hidden = !f.show(v); }); };
  body.onchange = fields.some(f => f.show) ? fit : null; fit();
  const close = () => { d.close(); $('edSave').onclick = $('edDelete').onclick = body.onchange = null; };
  if (actions && actions.length) { const row = el('div', 'ed-acts'); actions.forEach(([label, fn]) => row.appendChild(pbtn(label, () => fn(close)))); body.appendChild(row); }
  const err = el('p', 'key-status bad'); err.setAttribute('role', 'alert'); body.appendChild(err);
  $('edDelete').hidden = !onDelete;
  $('edDelete').onclick = async () => { close(); if (onDelete) await onDelete(); };
  $('edSave').onclick = () => { const problem = onSave(all()); if (problem) { err.textContent = problem; err.scrollIntoView({ block: 'nearest' }); return; } close(); };
  $('edCancel').onclick = $('edClose').onclick = close;
  d.showModal(); $('ed-' + fields[0].id).focus();
}
