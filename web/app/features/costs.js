// Costs: what the replies have cost, per model and per day.
import { el } from '../core/dom.js';
import { S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { pbtn } from '../ui/panel.js';
import { modelName } from '../chat/models.js';
import { openSettingsTab } from '../ui/settings-pages.js';
import { openEditor } from '../ui/editor.js';

const PRICE_DEFAULT = `# Price per million tokens in dollars. The first line whose name appears in the model name is used.
# name = input / output
opus = 5 / 25
sonnet = 3 / 15
haiku = 1 / 5
claude = 3 / 15
nano = 0.05 / 0.4
mini = 0.25 / 2
luna = 0.25 / 2
gpt = 1.25 / 10
deepseek-v4-pro = 0.55 / 2.2
deepseek = 0.28 / 0.42`;
if (!S.spend || typeof S.spend !== 'object' || !S.spend.days) S.spend = { days: {}, budget: 0 };
function priceOf(prov, model) {
  if (prov === 'local') return [0, 0];
  for (const line of String(S.prices || PRICE_DEFAULT).split('\n')) { const x = line.match(/^\s*([^#=]+?)\s*=\s*([\d.]+)\s*\/\s*([\d.]+)/); if (x && String(model || '').toLowerCase().includes(x[1].toLowerCase())) return [+x[2], +x[3]]; }
  return [2, 10];
}
const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const costOf = (k, r) => { const c = k.indexOf('::'), [pi, po] = priceOf(k.slice(0, c), k.slice(c + 2)); return r.in / 1e6 * pi + r.out / 1e6 * po; };
const daySpend = d => Object.entries(S.spend.days[d] || {}).reduce((n, [k, r]) => n + costOf(k, r), 0);
const monthSpend = (m = dayKey().slice(0, 7)) => Object.keys(S.spend.days).filter(d => d.startsWith(m)).reduce((n, d) => n + daySpend(d), 0);
const money = v => '$' + (v < 0.995 ? v.toFixed(v < 0.1 ? 3 : 2) : v < 100 ? v.toFixed(2) : Math.round(v));
export function addSpend(prov, model, u) {
  if (!u || (!u.in && !u.out) || !prov) return;
  const d = dayKey(), k = `${prov}::${model || '?'}`, day = S.spend.days[d] || (S.spend.days[d] = {}), r = day[k] || (day[k] = { in: 0, out: 0, n: 0 });
  r.in += u.in || 0; r.out += u.out || 0; r.n++;
  const keys = Object.keys(S.spend.days).sort(); if (keys.length > 400) keys.slice(0, keys.length - 400).forEach(x => delete S.spend.days[x]);
  if (S.spend.budget > 0 && S.spend.warned !== d && monthSpend() > S.spend.budget) { S.spend.warned = d; toast(`You passed your monthly budget of ${money(S.spend.budget)} (now ${money(monthSpend())}).`); }
  saveSettings();
}
// A step at the end of a reply (chat/turn.js): its tokens count towards what was spent.
export function countSpend(turn) { const { msg } = turn; if (msg.usage) addSpend(msg.provider || turn.provider, msg.model || turn.model, msg.usage); }
export function openCosts() { openSettingsTab('usage'); }
export function fillCosts(body) {
  body.textContent = ''; {
    const now = new Date(), m = dayKey().slice(0, 7), month = monthSpend(m), today = daySpend(dayKey());
    const prevM = dayKey(new Date(now.getFullYear(), now.getMonth() - 1, 15).getTime()).slice(0, 7);
    const big = el('div', 'pn-big');
    [[money(today), 'today'], [money(month), 'this month'], [money(monthSpend(prevM)), 'last month'], [money(month / now.getDate() * new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()), 'expected this month']]
      .forEach(([v, l]) => { const d = el('div'), b = el('b'), s = el('span'); b.textContent = v; s.textContent = l; d.append(b, s); big.appendChild(d); });
    body.appendChild(big);
    if (S.spend.budget > 0) { const p = Math.min(1, month / S.spend.budget), w = el('div', 'meter' + (month > S.spend.budget ? ' is-over' : '')), i = el('i'); i.style.width = (p * 100).toFixed(1) + '%'; w.appendChild(i); const t = el('p', 'pn-note'); t.textContent = `${money(month)} of your ${money(S.spend.budget)} monthly budget`; body.append(w, t); }
    const days = Array.from({ length: 30 }, (_, k) => dayKey(Date.now() - (29 - k) * 86400e3)), vals = days.map(daySpend), top = Math.max(...vals, 0.0001);
    const h = el('p', 'pn-note'); h.textContent = 'Last 30 days'; body.appendChild(h);
    const bars = el('div', 'bars'); days.forEach((d, k) => { const i = el('i'); i.style.height = (vals[k] / top * 100).toFixed(1) + '%'; i.title = `${d}: ${money(vals[k])}`; bars.appendChild(i); }); body.appendChild(bars);
    const rows = {}; Object.keys(S.spend.days).filter(d => d.startsWith(m)).forEach(d => Object.entries(S.spend.days[d]).forEach(([k, r]) => { const x = rows[k] || (rows[k] = { in: 0, out: 0, n: 0 }); x.in += r.in; x.out += r.out; x.n += r.n; }));
    const tb = el('table', 'pn-table'); tb.innerHTML = '<tr><th>Model, this month</th><th>Requests</th><th>Tokens in</th><th>Tokens out</th><th>Cost</th></tr>';
    Object.entries(rows).sort((a, b) => costOf(b[0], b[1]) - costOf(a[0], a[1])).forEach(([k, r]) => { const c = k.indexOf('::'), tr = el('tr'); [modelName(k.slice(0, c), k.slice(c + 2)) + (k.startsWith('local::') ? ' (local)' : ''), r.n, r.in.toLocaleString(), r.out.toLocaleString(), money(costOf(k, r))].forEach(v => { const td = el('td'); td.textContent = v; tr.appendChild(td); }); tb.appendChild(tr); });
    if (!Object.keys(rows).length) { const tr = el('tr'), td = el('td'); td.colSpan = 5; td.textContent = 'Nothing used yet this month.'; tr.appendChild(td); tb.appendChild(tr); }
    body.appendChild(tb);
    const note = el('p', 'pn-note'); note.style.marginTop = '10px'; note.textContent = 'Counted on your devices from the tokens each service reports, with the prices below. These are estimates: your invoice from each service is what counts. Web searches, images and speech are not included.'; body.appendChild(note);
    const foot = el('div', 'pn-foot');
    foot.append(pbtn(S.spend.budget ? `Budget: ${money(S.spend.budget)}` : 'Set a monthly budget', () => openEditor({ title: 'Monthly budget', saveLabel: 'Save', values: { budget: S.spend.budget ? String(S.spend.budget) : '' },
        fields: [{ id: 'budget', label: 'Budget per month in dollars', placeholder: '20', help: 'You get a warning when you pass it. Leave empty for no budget.' }],
        onSave: v => { const n = parseFloat(String(v.budget).replace(',', '.')); S.spend.budget = n > 0 ? n : 0; delete S.spend.warned; saveSettings(); setTimeout(openCosts); } })),
      pbtn('Prices', () => openEditor({ title: 'Prices per million tokens', saveLabel: 'Save prices', values: { prices: S.prices || PRICE_DEFAULT },
        fields: [{ id: 'prices', label: 'One line per model name: name = input / output', type: 'textarea', help: 'Check the current prices on the pricing page of each service. The first matching line wins, so put specific names first.' }],
        onSave: v => { S.prices = v.prices.trim() || ''; if (S.prices === PRICE_DEFAULT) delete S.prices; saveSettings(); setTimeout(openCosts); } })),
      pbtn('Reset', async () => { if (await confirmDialog('Reset the cost overview?', 'All counted usage is cleared on every device.', 'Reset')) { S.spend = { days: {}, budget: S.spend.budget }; saveSettings(); openCosts(); } }, 'btn btn-danger'));
    body.appendChild(foot);
  }
}
