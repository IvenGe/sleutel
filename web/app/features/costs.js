// Costs: what the replies have cost, per model and per day, and what the scheduled tasks cost on the server.
import { el } from '../core/dom.js';
import { PROVIDERS } from '../core/providers.js';
import { S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { pbtn } from '../ui/panel.js';
import { modelName } from '../chat/models.js';
import { openSettingsAt } from '../ui/settings-pages.js';
import { openEditor } from '../ui/editor.js';

const PRICE_DEFAULT = `# Price per million tokens in dollars. The first line whose name appears in the model name is used.
# name = input / output
opus = 5 / 25
sonnet = 3 / 15
haiku = 1 / 5
claude = 3 / 15
gemini-4-neon = 3 / 15
gemini-4-hydrogen = 1.5 / 7.5
gemini-4 = 4 / 20
flash-lite = 0.3 / 2.5
gemini = 0.83 / 4.13
kimi = 0.25 / 8.8
nano = 0.05 / 0.4
mini = 0.25 / 2
luna = 0.25 / 2
gpt = 1.25 / 10
deepseek-v4-pro = 0.55 / 2.2
deepseek = 0.28 / 0.42`;
if (!S.spend || typeof S.spend !== 'object' || !S.spend.days) S.spend = { days: {}, budget: 0 };
// The price of a model: from the prices the person wrote if they did, else the price its service lists for it (OpenRouter),
// else from the prices above. A model of a service the person added by its address costs nothing unless a line names it.
// It comes as [in, out, how]; how says where it came from, for the line under the model in the table: 'free' (on this
// computer), 'yours', 'listed', 'default' (also a line of the person's that the default prices have as well), 'none'
// (an added AI without a line) or 'guess' (a model no line names).
const fromTable = (table, model) => { for (const line of String(table).split('\n')) { const x = line.match(/^\s*([^#=]+?)\s*=\s*([\d.]+)\s*\/\s*([\d.]+)/); if (x && String(model || '').toLowerCase().includes(x[1].toLowerCase())) return [+x[2], +x[3]]; } return null; };
function priceOf(prov, model) {
  if (prov === 'local') return [0, 0, 'free'];
  const listed = ((S.models && S.models[prov]) || []).find(m => m && m.id === model && Array.isArray(m.price)), dflt = fromTable(PRICE_DEFAULT, model);
  const yours = S.prices ? fromTable(S.prices, model) : null;
  if (yours) return [...yours, dflt && dflt[0] === yours[0] && dflt[1] === yours[1] ? 'default' : 'yours'];
  if (listed) return [...listed.price, 'listed'];
  if (dflt && !S.prices) return [...dflt, 'default'];
  return PROVIDERS[prov] && PROVIDERS[prov].own ? [0, 0, 'none'] : [2, 10, 'guess'];
}
const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const costOf = (k, r) => { const c = k.indexOf('::'), [pi, po] = priceOf(k.slice(0, c), k.slice(c + 2)); return r.in / 1e6 * pi + r.out / 1e6 * po; };
// What scheduled tasks spent, as the server counted it: no page is open while they run. days were paid with a key
// of the user and count like the page's own, in the totals and against the budget; siteDays were paid with the key
// of the site, so they are shown apart and stay out of both. Kept apart from S.spend, which the devices add to.
let server = { days: {}, siteDays: {} };
const DAY = /^\d{4}-\d\d-\d\d$/, count = v => (Number.isFinite(v) && v > 0 ? v : 0);
// The days of the ledger as the server sent them, without what makes no sense to add up.
function cleanDays(days) {
  const out = {};
  for (const [d, rows] of Object.entries(days && typeof days === 'object' ? days : {})) {
    if (!DAY.test(d) || !rows || typeof rows !== 'object') continue;
    for (const [k, r] of Object.entries(rows)) if (k.includes('::') && r && typeof r === 'object') (out[d] || (out[d] = {}))[k] = { in: count(r.in), out: count(r.out), n: count(r.n) };
  }
  return out;
}
const spendOn = (days, d) => Object.entries(days[d] || {}).reduce((n, [k, r]) => n + costOf(k, r), 0);
const monthOf = (days, m) => Object.keys(days).filter(d => d.startsWith(m)).reduce((n, d) => n + spendOn(days, d), 0);
const daySpend = d => spendOn(S.spend.days, d) + spendOn(server.days, d);
const monthSpend = (m = dayKey().slice(0, 7)) => monthOf(S.spend.days, m) + monthOf(server.days, m);
const money = v => '$' + (v < 0.995 ? v.toFixed(v < 0.1 ? 3 : 2) : v < 100 ? v.toFixed(2) : Math.round(v));
// The line under a model in the table: the service that ran it and the price this overview used for it.
function priceLine(prov, model) {
  const [pin, pout, how] = priceOf(prov, model), service = (PROVIDERS[prov] || {}).name || 'A removed service';
  if (how === 'free') return 'On your computer · free';
  if (how === 'none') return `${service} · no price set, add a line under Prices`;
  const used = { yours: 'your price', listed: `${service}'s price`, default: 'default price', guess: 'a guess (add a line under Prices)' }[how];
  return `${service} · $${pin.toFixed(2)} / $${pout.toFixed(2)} per million, ${used}`;
}
// The first cell of a row: the model by name, and under it the line above, so that the same model of two services reads
// apart and the price that was used can be checked.
function modelCell(k) {
  const c = k.indexOf('::'), prov = k.slice(0, c), model = k.slice(c + 2), td = el('td'), name = el('div', 'cost-model'), via = el('div', 'cost-via');
  name.textContent = modelName(prov, model); via.textContent = priceLine(prov, model);
  td.append(name, via);
  return td;
}
// Warns once a day while this month's costs are over the budget. Gives whether it warned.
function checkBudget() {
  const d = dayKey();
  if (!(S.spend.budget > 0) || S.spend.warned === d || monthSpend() <= S.spend.budget) return false;
  S.spend.warned = d; toast(`You passed your monthly budget of ${money(S.spend.budget)} (now ${money(monthSpend())}).`); return true;
}
export function addSpend(prov, model, u) {
  if (!u || (!u.in && !u.out) || !prov) return;
  const d = dayKey(), k = `${prov}::${model || '?'}`, day = S.spend.days[d] || (S.spend.days[d] = {}), r = day[k] || (day[k] = { in: 0, out: 0, n: 0 });
  r.in += u.in || 0; r.out += u.out || 0; r.n++;
  const keys = Object.keys(S.spend.days).sort(); if (keys.length > 400) keys.slice(0, keys.length - 400).forEach(x => delete S.spend.days[x]);
  checkBudget();
  saveSettings();
}
// Fetches the server's count, and warns when it takes this month over the budget. Gives whether it got the count.
// This happens when the page starts, every ten minutes while it is in view, and when the costs are opened.
async function loadServerSpend() {
  if (!SYNC.on()) return false;
  try { const j = await SYNC.api('GET', '/spend'); server = { days: cleanDays(j && j.days), siteDays: cleanDays(j && j.siteDays) }; } catch { return false; }
  if (checkBudget()) saveSettings();
  return true;
}
setTimeout(loadServerSpend, 4500);
setInterval(() => { if (document.visibilityState === 'visible') loadServerSpend(); }, 10 * 60e3);
export function openCosts() { openSettingsAt(costsSettings.box); }
export const costsCommand = { name: 'costs', note: 'show what you spent', run: () => openCosts() };
// What this feature has in Settings: a box filled by fillCosts.
export const costsSettings = { box: 'setUsage', fill: fillCosts };
// Shows the costs with what is known at once, and again when the server's count has come in. Says when that is done,
// so that a way into Settings gives the focus to a button of the second drawing, not of the first.
export function fillCosts(body) {
  paintCosts(body);
  return loadServerSpend().then(got => { if (got && body.isConnected) paintCosts(body); });
}
function paintCosts(body) {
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
    const rows = {}; [S.spend.days, server.days].forEach(days => Object.keys(days).filter(d => d.startsWith(m)).forEach(d => Object.entries(days[d]).forEach(([k, r]) => { const x = rows[k] || (rows[k] = { in: 0, out: 0, n: 0 }); x.in += r.in; x.out += r.out; x.n += r.n; })));
    const tb = el('table', 'pn-table'); tb.innerHTML = '<tr><th>Model, this month</th><th>Requests</th><th>Tokens in</th><th>Tokens out</th><th>Cost</th></tr>';
    Object.entries(rows).sort((a, b) => costOf(b[0], b[1]) - costOf(a[0], a[1])).forEach(([k, r]) => {
      const tr = el('tr'); tr.appendChild(modelCell(k));
      [r.n, r.in.toLocaleString(), r.out.toLocaleString(), money(costOf(k, r))].forEach(v => { const td = el('td'); td.textContent = v; tr.appendChild(td); });
      tb.appendChild(tr);
    });
    if (!Object.keys(rows).length) { const tr = el('tr'), td = el('td'); td.colSpan = 5; td.textContent = 'Nothing used yet this month.'; tr.appendChild(td); tb.appendChild(tr); }
    body.appendChild(tb);
    const tasks = monthOf(server.days, m), site = Object.keys(server.siteDays).filter(d => d.startsWith(m)).flatMap(d => Object.entries(server.siteDays[d]));
    const runs = site.reduce((n, [, r]) => n + r.n, 0), siteCost = site.reduce((n, [k, r]) => n + costOf(k, r), 0);
    const note = el('p', 'pn-note'); note.style.marginTop = '10px'; note.textContent = 'Counted on your devices, and on the server for scheduled tasks, from the tokens each service reports, with the prices shown per model (change them under Prices). These are estimates: your invoice from each service is what counts. Web searches, images and speech are not included.'
      + (tasks > 0 ? ` Scheduled tasks cost ${money(tasks)} of this month.` : ''); body.appendChild(note);
    if (runs) { const p = el('p', 'pn-note'); p.textContent = `Scheduled tasks also asked a model ${runs} time${runs === 1 ? '' : 's'} this month with the API key of this Sleutel server, about ${money(siteCost)}. Whoever runs the server pays for that, so it is not in your costs or your budget.`; body.appendChild(p); }
    const foot = el('div', 'pn-foot');
    foot.append(pbtn(S.spend.budget ? `Budget: ${money(S.spend.budget)}` : 'Set a monthly budget', () => openEditor({ title: 'Monthly budget', saveLabel: 'Save', values: { budget: S.spend.budget ? String(S.spend.budget) : '' },
        fields: [{ id: 'budget', label: 'Budget per month in dollars', placeholder: '20', help: 'You get a warning when you pass it. Leave empty for no budget.' }],
        onSave: v => { const n = parseFloat(String(v.budget).replace(',', '.')); S.spend.budget = n > 0 ? n : 0; delete S.spend.warned; saveSettings(); setTimeout(openCosts); } })),
      pbtn('Prices', () => openEditor({ title: 'Prices per million tokens', saveLabel: 'Save prices', values: { prices: S.prices || PRICE_DEFAULT },
        fields: [{ id: 'prices', label: 'One line per model name: name = input / output', type: 'textarea', help: 'Check the current prices on the pricing page of each service. The first matching line wins, so put specific names first. ' +
          'Your lines win over the price a service lists (OpenRouter).' }],
        onSave: v => { S.prices = v.prices.trim() || ''; if (S.prices === PRICE_DEFAULT) delete S.prices; saveSettings(); setTimeout(openCosts); } })),
      pbtn('Reset', async () => {
        if (!(await confirmDialog('Reset the cost overview?', 'All counted usage is cleared on every device.', 'Reset'))) return;
        // The server's count of the scheduled tasks goes first: if it stayed, the costs would come back at the next look.
        if (SYNC.on()) { try { await SYNC.api('DELETE', '/spend', {}); } catch { toast('The cost overview could not be reset, because the server could not be reached. Try again.'); return; } }
        server = { days: {}, siteDays: {} }; S.spend = { days: {}, budget: S.spend.budget }; saveSettings(); openCosts();
      }, 'btn btn-danger'));
    body.appendChild(foot);
  }
}
