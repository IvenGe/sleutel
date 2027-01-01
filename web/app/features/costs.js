// Costs: what the replies have cost, per model and per day, and what the scheduled tasks cost on the server; what a chat
// cost so far, in its menu; and the monthly budget, which Send asks about once this month is over it.
import { el } from '../core/dom.js';
import { I } from '../core/icons.js';
import { PROVIDERS } from '../core/providers.js';
import { chatTotal, costOf as priced, money, ownLines, priceOf as pricedAs, PRICE_DEFAULT, priceText, replyCost } from '../core/prices.js';
import { S } from '../core/settings.js';
import { saveSettings } from '../core/save.js';
import { SYNC } from '../core/sync.js';
import { serverWords } from '../core/server.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { pbtn } from '../ui/panel.js';
import { modelName } from '../chat/models.js';
import { openSettingsAt } from '../ui/settings-pages.js';
import { openEditor } from '../ui/editor.js';

if (!S.spend || typeof S.spend !== 'object' || !S.spend.days) S.spend = { days: {}, budget: 0 };
// The price of a model (core/prices.js): from the prices the person wrote, else the price its service lists for it
// (OpenRouter), else from the default prices, by version first and family second. [in, out, how, cached]: how is what the
// line under the model in the table says.
const priceOf = (prov, model) => pricedAs(prov, model, S.prices, S.models);
// What one reply cost, by the same prices as the costs here, so that what a work plan says its steps cost (features/plan.js)
// agrees with this page; null where the line under the reply names no price: a model no line prices, or all of it on
// this computer.
export const replyPrice = m => replyCost(m, S.prices, S.models);
const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// What the tokens of a model (k: 'provider::model') cost: r is { in, out, n } with cr and cw, the input read from a cache
// and written to it, where there was any; a record of before has neither and counts as input that was not cached.
const costOf = (k, r) => { const c = k.indexOf('::'); return priced(k.slice(0, c), k.slice(c + 2), r, S.prices, S.models); };
// What scheduled tasks spent, as the server counted it: no page is open while they run. days were paid with a key
// of the user and count like the page's own, in the totals and against the budget; siteDays were paid with the key
// of the site, so they are shown apart and stay out of both. Kept apart from S.spend, which the devices add to.
let server = { days: {}, siteDays: {} };
const DAY = /^\d{4}-\d\d-\d\d$/, count = v => (Number.isFinite(v) && v > 0 ? v : 0);
// Adds cr and cw of u to a record, each only above 0: a record without a cache stays { in, out, n }.
const withKinds = (r, u) => { for (const x of ['cr', 'cw']) if (count(u[x]) > 0) r[x] = (r[x] || 0) + count(u[x]); return r; };
// The days of the ledger as the server sent them, without what makes no sense to add up.
function cleanDays(days) {
  const out = {};
  for (const [d, rows] of Object.entries(days && typeof days === 'object' ? days : {})) {
    if (!DAY.test(d) || !rows || typeof rows !== 'object') continue;
    for (const [k, r] of Object.entries(rows)) if (k.includes('::') && r && typeof r === 'object') (out[d] || (out[d] = {}))[k] = withKinds({ in: count(r.in), out: count(r.out), n: count(r.n) }, r);
  }
  return out;
}
const spendOn = (days, d) => Object.entries(days[d] || {}).reduce((n, [k, r]) => n + costOf(k, r), 0);
const monthOf = (days, m) => Object.keys(days).filter(d => d.startsWith(m)).reduce((n, d) => n + spendOn(days, d), 0);
const daySpend = d => spendOn(S.spend.days, d) + spendOn(server.days, d);
const monthSpend = (m = dayKey().slice(0, 7)) => monthOf(S.spend.days, m) + monthOf(server.days, m);
// The line under a model in the table: the service that ran it and the price this overview used for it.
function priceLine(prov, model) {
  const [pin, pout, how] = priceOf(prov, model), service = (PROVIDERS[prov] || {}).name || 'A removed service';
  if (how === 'free') return 'On your computer · free';
  if (how === 'none') return `${service} · no price set, add a line under Prices`;
  const used = { yours: 'your price', listed: `${service}'s price`, default: 'default price', family: 'default price of its family, an estimate', guess: 'a guess (add a line under Prices)' }[how];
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
// Whether Send asks before a message goes: there is a budget, this month's costs are over it, and it did not ask today.
export const overBudget = () => S.spend.budget > 0 && monthSpend() > S.spend.budget && S.spend.asked !== dayKey();
// This month's costs and the budget while the costs are over it, else null: a work plan pauses before its next step then
// (features/plan.js), whether or not Send asked today, as its steps go out without Send.
export const pastBudget = () => S.spend.budget > 0 && monthSpend() > S.spend.budget ? { month: monthSpend(), budget: S.spend.budget } : null;
// The question of Send (chat/send.js submit). Either answer counts as asked for today. Gives whether to send.
export async function askBudget() {
  const month = monthSpend(), budget = S.spend.budget;
  const yes = await confirmDialog('Over your budget', `This month: ${money(month)} of your ${money(budget)} budget. Send anyway?`, 'Send anyway');
  S.spend.asked = dayKey(); saveSettings();
  return yes;
}
// What a chat cost so far, as a line of its menu (main.js setChatMenu): it opens Usage & costs. No line while the chat
// cost less than $0.001, so the menu of a chat that cost nothing worth saying stays as it was. When a part of it is an
// estimate, as the line under such a reply says, the menu says "about" too.
export function costEntry(c) {
  const { sum: v, rough } = chatTotal(c, S.prices, S.models);
  return v >= 0.001 ? { label: 'Cost of this chat', sub: `${priceText(v, rough)} so far`, icon: I.coin, dialog: true, run: openCosts } : null;
}
// The line between the person's own prices and the default ones in the Prices editor.
const PRICES_BELOW = '# Your own prices go above this line; the default prices follow. Only your own lines are saved: a default line you change becomes one of them.';
// Counts what a request took, on the day it was made: its input (with what of it was read from a cache and written to
// it, kept only when there was any) and its output.
export function addSpend(prov, model, u) {
  if (!u || (!u.in && !u.out) || !prov) return;
  const d = dayKey(), k = `${prov}::${model || '?'}`, day = S.spend.days[d] || (S.spend.days[d] = {}), r = day[k] || (day[k] = { in: 0, out: 0, n: 0 });
  r.in += u.in || 0; r.out += u.out || 0; withKinds(r, u); r.n++;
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
    // The 30 calendar days up to today, each at its noon: steps of 24 hours on the clock would skip the day the clocks go
    // forward and count the day they go back twice, in the hour after midnight and the hour before it.
    const days = Array.from({ length: 30 }, (_, k) => dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (29 - k), 12).getTime())), vals = days.map(daySpend), top = Math.max(...vals, 0.0001);
    const h = el('p', 'pn-note'); h.textContent = 'Last 30 days'; body.appendChild(h);
    // Nothing used on any of the 30 days: the words say so where 30 empty bars would stand. Use, not cost, decides: a request
    // to a model that costs nothing (a local one, or one without a price) draws the bars, as the table under them lists it.
    const usedOn = d => [S.spend.days, server.days].some(src => src[d] && Object.values(src[d]).some(r => r && (count(r.n) > 0 || count(r.in) > 0 || count(r.out) > 0)));
    if (!days.some(usedOn)) { const none = el('p', 'pn-note'); none.textContent = 'Nothing used in the last 30 days.'; body.appendChild(none); }
    else { const bars = el('div', 'bars'); days.forEach((d, k) => { const i = el('i'); i.style.height = (vals[k] / top * 100).toFixed(1) + '%'; i.title = `${d}: ${money(vals[k])}`; bars.appendChild(i); }); body.appendChild(bars); }
    const rows = {}; [S.spend.days, server.days].forEach(days => Object.keys(days).filter(d => d.startsWith(m)).forEach(d => Object.entries(days[d]).forEach(([k, r]) => { const x = rows[k] || (rows[k] = { in: 0, out: 0, n: 0 }); x.in += count(r.in); x.out += count(r.out); x.n += count(r.n); withKinds(x, r); })));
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
    const cache = el('p', 'pn-note'); cache.textContent = 'Input read from a cache counts at its lower price. A request that broke off counts what its service reported before it did.'; body.appendChild(cache);
    if (runs) { const p = el('p', 'pn-note'); p.textContent = `Scheduled tasks also asked a model ${runs} time${runs === 1 ? '' : 's'} this month with the API key of this Sleutel server, about ${money(siteCost)}. Whoever runs the server pays for that, so it is not in your costs or your budget.`; body.appendChild(p); }
    const foot = el('div', 'pn-foot');
    foot.append(pbtn(S.spend.budget ? `Budget: ${money(S.spend.budget)}` : 'Set a monthly budget', () => openEditor({ title: 'Monthly budget', saveLabel: 'Save', values: { budget: S.spend.budget ? String(S.spend.budget) : '' },
        fields: [{ id: 'budget', label: 'Budget per month in dollars', placeholder: '20', help: 'Send asks you first once this month\'s costs are over it, at most once a day. Leave empty for no budget.' }],
        onSave: v => { const n = parseFloat(String(v.budget).replace(',', '.')); S.spend.budget = n > 0 ? n : 0; delete S.spend.warned; delete S.spend.asked; saveSettings(); setTimeout(openCosts); } })),
      // The editor opens with the person's own lines, then the default prices under a line that says so; what is saved is
      // the person's lines alone, so that a copy of the default prices never stands above a price that comes later.
      pbtn('Prices', () => openEditor({ title: 'Prices per million tokens', saveLabel: 'Save prices', values: { prices: [ownLines(S.prices), PRICES_BELOW, PRICE_DEFAULT].filter(Boolean).join('\n') },
        fields: [{ id: 'prices', label: 'One line per model name: name = input / output, and the price of cached input as a third number if you like', type: 'textarea', help: 'Check the current prices on the pricing page of each service. The first matching line wins, so put specific names first. ' +
          'Your lines win over the price a service lists (OpenRouter).' }],
        onSave: v => { const mine = ownLines(v.prices); if (mine) S.prices = mine; else delete S.prices; saveSettings(); setTimeout(openCosts); } })),
      pbtn('Reset', async () => {
        if (!(await confirmDialog('Reset the cost overview?', 'All counted usage is cleared on every device.', 'Reset'))) return;
        // The server's count of the scheduled tasks goes first: if it stayed, the costs would come back at the next look.
        // What went wrong is said in the words of the rest of Settings (core/server.js serverWords), where a sign-in to
        // this site that ran out is renewed in another tab: /costs opens this page from a private chat, which a reload
        // would end without asking (features/private.js).
        if (SYNC.on()) { try { await SYNC.api('DELETE', '/spend', {}); } catch (e) { toast('The cost overview was not reset. ' + serverWords(e, { elsewhere: true })); return; } }
        server = { days: {}, siteDays: {} }; S.spend = { days: {}, budget: S.spend.budget }; saveSettings(); openCosts();
      }, 'btn btn-danger'));
    body.appendChild(foot);
  }
}
