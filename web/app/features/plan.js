// The work plan: a large task is split into steps that run one after the other.
import { I } from '../core/icons.js';
import { $, el, isSmall } from '../core/dom.js';
import { app, holdChat } from '../core/app.js';
import { S } from '../core/settings.js';
import { answerOf, current, plainText } from '../core/chats.js';
import { saveChats, saveSettings } from '../core/save.js';
import { withBytes } from '../core/stored.js';
import { toast } from '../ui/toast.js';
import { retry, runAssistant, tellNews } from '../chat/send.js';
import { renderThread, toBottom } from '../ui/thread.js';
import { renderAll } from '../ui/navigation.js';
import { heldStep, markRead, markSeen, maskCount, maskFiles, maskLabel, maskOn, maskText, readAll, readForNames, unmaskText } from './mask.js';
import { askOnce, onCountChange, requestsPerStep } from './council.js';
import { pastBudget, replyPrice } from './costs.js';
import { commandRounds, costLine, finishedToast, limitOf, mayAsk, PLAN_LIMITS, pausedToast, pausedWhy } from '../core/plan-count.js';
import { PROVIDERS } from '../core/providers.js';
import { openEditor } from '../ui/editor.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';
import { selectEl, settingRow, switchEl } from '../ui/controls.js';
import { saveSetting } from '../ui/settings-save.js';

const PLAN_PROMPT = `You plan work for a chat assistant. The assistant will carry out your plan itself, one step per reply, and sees the whole conversation (including earlier steps) at every step.
Turn the user's latest request into a work plan. Use as few steps as possible, but split big or repetitive work into steps that each fit comfortably in one reply, for example batches of about 10 items, one chapter, one file or one section. Give 2 to 20 steps. If the request is small enough for one good reply, give exactly 1 step.
Each step gets a short title in the user's language (at most 8 words) and, where useful, one sentence of detail saying exactly what that step must produce.
Reply with JSON only, nothing else: {"title":"<short name for the whole job, in the user's language>","steps":[{"title":"…","detail":"…"}]}`;
const planText = p => `**Work plan: ${p.title}**\n\n${p.steps.map((s, i) => `${i + 1}. ${s.title}`).join('\n')}`;
let planRunning = null;   // id of the chat whose plan is being worked on
// What a plan note says that the person may have written: the name of the plan and of its steps, with their details.
// Under the privacy mask the local model reads it for names once, not again at every step (chat/send.js); not at all
// when the plan came back from the service under the mask (makePlan).
export const planWords = p => [p.title, ...p.steps.map(s => `${s.title}${s.detail ? ` (${s.detail})` : ''}`)].join('\n');
export function planNote(p, i) {
  return `You are working through a work plan for the user, one step per reply.\nPlan: ${p.title}\n${p.steps.map((s, j) => `${j + 1}. ${s.title}${s.detail ? ` (${s.detail})` : ''}${j < i ? ' [done]' : j === i ? ' [now]' : ''}`).join('\n')}\n\nDo only step ${i + 1} now, completely, and give its full result. Do not start later steps and do not ask whether to continue: the app moves on to the next step by itself.${i === p.steps.length - 1 ? ' This is the last step.' : ''}`;
}
export async function makePlan(chat) {
  const controller = new AbortController(), masked = maskOn(chat, S.provider);
  // Under the mask a step about it comes first, and stays with the plan: what was masked, and what the local model could
  // not read. The step that says the plan is being made goes when it is there.
  const making = { t: 'route', label: 'Making a work plan', reason: '' }, shield = masked && { t: 'route', label: 'Masking private values', reason: '' };
  const msg = { role: 'assistant', content: [{ type: 'text', text: '' }], provider: S.provider, model: S.model, pending: true, steps: [shield || making] };
  // As with a reply (chat/send.js): the thread is busy while the plan is made, and sending scrolls down to it unless
  // Settings › Appearance says to keep the place in the chat.
  // app.streaming.at: when the plan last moved (a step of the mask, the answer), as for a reply (chat/send.js).
  const live = { controller, chatId: chat.id, at: Date.now() };
  chat.messages.push(msg); app.streaming = live; $('thread').setAttribute('aria-busy', 'true');
  renderAll(); if (S.look?.scrollOnSend !== false) toBottom();
  let plan = null, note = '';
  try {
    // Under the mask the local model reads the conversation, its files and your own instructions for names before the
    // plan is asked for on a service (features/mask.js readForNames). A PDF is read on this device first.
    if (masked) {
      const say = t => { shield.reason = t; live.at = Date.now(); renderThread(); };
      await maskFiles(chat, chat, say);
      try { note = await readForNames(chat, controller.signal, { msgs: chat.messages, mine: [S.system], files: true, say }); }
      catch (e) { heldStep(shield, e); throw e; }
      const before = maskCount(chat);
      [...chat.messages.filter(m => !m.pending).flatMap(m => [plainText(m), ...m.content.filter(b => b.type === 'text' && b.fileName).map(b => b.text)]), S.system].forEach(t => maskText(chat, t));
      const now = maskCount(chat);
      Object.assign(shield, { label: maskLabel(now, note), reason: [now > before ? `${now - before} new` : '', note].filter(Boolean).join(', '), done: true });
      msg.steps.push(making); renderThread();
    }
    // The files kept on the Sleutel server go along as they were attached (core/stored.js); under the mask askOnce reads
    // them itself (maskFiles). One of the newest message that cannot be fetched gives no plan: the reply then says why.
    const planChat = masked ? chat : (await withBytes(chat, { signal: controller.signal })).chat;
    const raw = await askOnce(chat, planChat, S.provider, S.model, [S.system.trim(), PLAN_PROMPT].filter(Boolean).join('\n\n'), controller.signal);
    live.at = Date.now();
    const m = raw.match(/\{[\s\S]*\}/); const j = m ? JSON.parse(m[0]) : null;
    // A plan that came back under the mask while all that went out was read holds no name the mask does not know: its
    // steps are not read for names again (runPlan); one the local model could not read for, or did not read for at all
    // (readAll), is.
    const steps = (j && Array.isArray(j.steps) ? j.steps : []).map(s => ({ title: unmaskText(chat, String(s.title || s || '').trim()).slice(0, 140), detail: unmaskText(chat, String(s.detail || '').trim()).slice(0, 400), status: 'todo', ...(masked && readAll(controller.signal) ? { masked: true } : {}) })).filter(s => s.title).slice(0, 30);
    if (steps.length > 1) plan = { title: unmaskText(chat, String(j.title || 'Work plan')).slice(0, 80), steps, state: S.planReview ? 'draft' : 'paused', created: Date.now() };
  } catch (e) { if (e.name === 'AbortError') { msg.stopped = true; } }
  app.streaming = null; delete msg.pending; $('thread').setAttribute('aria-busy', 'false');
  msg.steps = msg.steps.filter(st => st !== making); msg.steps.forEach(st => { if (msg.stopped && !st.done) st.stopped = true; st.done = true; }); if (!msg.steps.length) delete msg.steps;
  if (msg.stopped) { msg.content[0].text = ''; saveChats(); renderAll(); return; }
  if (!plan) { chat.messages.pop(); renderAll(); await runAssistant(chat); return; }   // small request, or no usable plan: just answer
  msg.planMsg = true;
  msg.content[0].text = planText(plan);
  if (masked) { msg.masked = readAll(controller.signal); if (msg.masked) markSeen(chat, [planWords(plan)]); }
  chat.plan = plan; chat.updatedAt = Date.now(); saveChats(); renderAll();
  // The thread is no live region (index.html): a plan that waits to be checked says so in the status line outside it.
  if (plan.state === 'draft' && app.currentId === chat.id) tellNews(chat.id, `Work plan ready: ${plan.title}, ${plan.steps.length} steps. Check it, then choose Start.`);
  if (plan.state !== 'draft') await runPlan(chat, 1);                 // the run counts the request for the plan too
}
// What keeps the reply to a step from finishing it, or '' when it does: it holds an answer, without an error, and was
// not stopped, cut off at the length limit, declined by the model or paused halfway.
const SHORT = { max_tokens: 'reached the length limit and was cut off', refusal: 'was declined by the model', pause_turn: 'was not finished' };
function unfinished(m) {
  if (!m || m.role !== 'assistant' || m.pending) return 'got no reply';
  return m.error ? 'failed' : m.stopped ? 'was stopped' : SHORT[m.stopReason] || (answerOf(m).trim() ? '' : 'came back empty');
}
// What the steps still to do will cost, measured, never fetched: the average price of the replies of this plan that
// finished a step (after the last plan in the chat, each the reply right after the question of its step), times the
// steps left. Only the version that finished the step counts, as Retry keeps an earlier one under it. null before a
// step is done, and when the price of one of them is not known (a model no line prices, all of it on this computer),
// so that the line says no price rather than a wrong one.
function priceLeft(c, left) {
  const ms = c.messages, from = ms.map(m => !!m.planMsg).lastIndexOf(true);
  if (from < 0) return null;
  const prices = [];
  for (let i = from + 1; i < ms.length - 1; i++) if (ms[i].role === 'user' && ms[i].planStep && !unfinished(ms[i + 1])) prices.push(replyPrice(ms[i + 1]));
  if (!prices.length || prices.some(v => v == null)) return null;
  return prices.reduce((a, v) => a + v, 0) / prices.length * left;
}
// The chat with this id while it has a plan. A sync may have put a new copy of a chat in place of the one a step was
// asked in, so a chat is looked up by its id each time, and never kept.
const planChat = id => { const c = app.chats.find(x => x.id === id); return c && c.plan ? c : null; };
// Whether the next answer in this chat has it named, as chat/send.js nameChat does after the first answer: a request of
// its own to the small model of the service, which the run and the line above Start count.
const namesChat = c => !c.titled && !!S.autoTitle && !c.branchOf;
// The question of a step when it ends the chat, alone or with the reply to it.
function stepAtEnd(c) {
  const n = c.messages.length, last = c.messages[n - 1], q = last && last.role === 'assistant' ? c.messages[n - 2] : last;
  return q && q.role === 'user' && q.planStep ? { q, reply: q === last ? null : last } : null;
}
// After the reply to a step (runPlan, and Retry under the reply of a step: main.js calls this whenever a reply is done):
// the step is done when its reply finished it, and that is saved at once, so that loading the page again during the
// next step does not do it again. Otherwise the step is to do again (failed, after an error), the plan pauses and its
// panel says why. Says whether the step is done.
export function settleStep(chatId) {
  const c = planChat(chatId), at = c && stepAtEnd(c), p = c && c.plan, st = at && p.steps[at.q.planStep - 1];
  if (!st) return false;
  const why = unfinished(at.reply), n = at.q.planStep;
  if (why) {
    st.status = at.reply && at.reply.error ? 'failed' : 'todo';
    p.why = { step: n, text: `Step ${n} ${why}. Continue asks for it again.` };
    if (p.state === 'running' || p.state === 'done') p.state = 'paused';
  } else {
    st.status = 'done'; st.at = Date.now();
    if (p.why && p.why.step === n) delete p.why;
    if (planRunning !== c.id && p.steps.every(s => s.status === 'done')) p.state = 'done';     // Retry finished the last open step
  }
  saveChats(); paintPlan();
  return !why;
}
// Asks step i. When the chat ends with the question of this step already, unanswered or with a reply that did not finish
// it (an earlier try), that question is asked again, so that no request holds two questions in a row: a reply without
// a word of its own (it failed, or was stopped, before any text came) goes, and one with text (cut off, declined, or
// stopped or failed halfway) or with versions stays as an earlier version, as Retry keeps it. A question of the plan
// that came to nothing and is no longer asked (its step was changed) goes too.
async function askStep(c, i) {
  const p = c.plan, st = p.steps[i], text = `Step ${i + 1} of ${p.steps.length}: ${st.title}${st.detail ? '\n' + st.detail : ''}`;
  const at = stepAtEnd(c), r = at && at.reply, open = !!at && !!unfinished(r), gone = open && (!r || (!r.versions && !answerOf(r).trim()));
  if (open && at.q.planStep === i + 1 && plainText(at.q) === text) {
    saveChats(); paintPlan();
    if (!gone) return retry(c);
    if (r) c.messages.pop();
  } else {
    if (gone) c.messages.splice(c.messages.lastIndexOf(at.q));
    const q = { role: 'user', planStep: i + 1, content: [{ type: 'text', text }] };
    c.messages.push(st.masked ? markRead(q) : q);                    // a step the service wrote under the mask is not read for names (makePlan)
  }
  saveChats(); paintPlan();
  return runAssistant(c, { planNote: planNote(p, i) });
}
// A run: the steps one after the other, from Send (makePlan, which counts its request for the plan as asked), Start or
// Continue; Keep going goes on in the same run. Before each step after its first, the run pauses when that step would
// take it past the limit of requests (Settings › Modes › Work plan › Pause after), or while this month's costs are over
// the budget (Usage & costs), which Send asks about but the steps do not. A chat model on this computer costs nothing and
// is not paused for the budget, as Send does not ask about it either. The pause comes before anything of the step is
// asked or written, and says why; Continue is a new run, so it goes on with that step. The settings are read at every
// step: one changed during a run counts from the next step. What a step asks beyond its count is known only once it is
// done (the rounds of commands of its answer, the name of a new chat): it is counted then. The next step is reckoned to
// ask as much as the step before, and one more when it would have a new chat named. A step is never cut short, so a run
// can still go past its limit: with a step that runs more rounds of commands than the step before, and with its first
// step, which goes whatever it asks. The pause, or the toast when the plan finishes, then says it passed the limit and
// why (core/plan-count.js). Holding the limit inside a step would need chat/send.js to end the rounds of a reply there.
async function runPlan(chat, asked = 0) {
  const id = chat.id;
  let c = planChat(id); if (!c || planRunning || app.streaming) return;
  c.plan.state = 'running'; c.plan.hidden = false; delete c.plan.why; planRunning = id; saveChats(); paintPlan();
  // took: what the step before asked, rounds included; ran: the rounds of commands of this run; opened: what the run had
  // asked once its first step was done, without the rounds of that step
  let used = asked, first = true, took = 0, ran = 0, opened = 0;
  const cause = limit => used - ran <= limit ? 'commands' : opened > limit ? 'first' : '';    // why used passed the limit
  try {
    for (;;) {
      c = planChat(id);
      const p = c && c.plan, i = p && p.state === 'running' ? p.steps.findIndex(s => s.status !== 'done') : -1;
      if (i < 0) break;
      const per = requestsPerStep(), limit = limitOf(S.planLimit), month = (PROVIDERS[S.provider] || {}).onDevice ? null : pastBudget();
      const naming = namesChat(c);
      const kind = mayAsk({ first, used, per: Math.max(per, took) + (naming ? 1 : 0), limit, over: !!month });
      if (kind) {
        p.state = 'paused';
        p.why = { step: i + 1, text: pausedWhy(kind, { used, limit, step: i + 1, cause: cause(limit), ...month }), pause: true };
        toast(pausedToast(kind, limit, used));
        break;
      }
      const opening = first;
      first = false; used += per;                                    // counted as it is asked: the tries inside a reply add nothing
      p.steps[i].status = 'running';
      await askStep(c, i);
      // the reply is the last message of the chat it was asked in; nameChat marks that chat as named when it asks
      const rounds = commandRounds(c.messages[c.messages.length - 1]);
      used += naming && c.titled ? 1 : 0;
      if (opening) opened = used;
      used += rounds; ran += rounds; took = per + rounds;
      if (!settleStep(id)) break;
    }
    c = planChat(id);
    const p = c && c.plan, limit = limitOf(S.planLimit);
    if (p && p.steps.every(s => s.status === 'done')) { p.state = 'done'; delete p.why; toast(finishedToast(p.steps.length, { used, limit, cause: cause(limit) })); }
    else if (p && p.state === 'running') p.state = 'paused';
  } finally { planRunning = null; saveChats(); renderAll(); }
}
// For the questions on screen (lists that main.js gives to ui/message.js): the question of a step is marked as one,
// and an entry of its row wrapped in unlessPlanStep is left out. The plan wrote that question and counts its steps, so
// it gets no Edit button.
export const planStepClass = m => m.planStep && 'is-step';
export const unlessPlanStep = entry => ctx => !ctx.m.planStep && entry(ctx);
// The editor of the steps. What it saves goes into the plan of the chat as it is then, found by its id. While the editor
// is open the chat is busy (core/app.js holdChat): a newer copy from another device waits until the editor closes, by
// Save, Cancel, Esc or its close button, and is then merged with what was saved.
function editPlan(chat) {
  const id = chat.id, p0 = chat.plan, line = s => s.title + (s.detail ? ' — ' + s.detail : '');
  openEditor({ title: 'Edit work plan', saveLabel: 'Save plan', values: { title: p0.title, steps: p0.steps.map(line).join('\n') },
    fields: [{ id: 'title', label: 'Name of the job' }, { id: 'steps', label: 'Steps, one per line', type: 'textarea', help: 'Write "title — what to produce" to add detail. Steps that are already done stay done when you keep their line.' }],
    onSave: v => {
      const c = planChat(id), p = c && c.plan;
      if (!p) return 'This plan is gone.';
      const lines = v.steps.split('\n').map(x => x.trim()).filter(Boolean);
      if (!lines.length) return 'Give at least one step.';
      const old = new Map(p.steps.map(s => [line(s), s]));
      p.steps = lines.slice(0, 40).map(l => old.get(l) || (([t, ...d]) => ({ title: t.trim(), detail: d.join(' — ').trim(), status: 'todo' }))(l.split(' — ')));
      p.title = v.title || p.title;
      if (p.state === 'done' && p.steps.some(s => s.status !== 'done')) p.state = 'paused';
      // a pause names the step Continue asks next, which the edit may have moved: it goes, and Continue asks the first step
      // not done; the note of a step that failed stays while that step is there
      if (p.why && (p.why.pause || !p.steps[p.why.step - 1])) delete p.why;
      // the plan in the chat follows the edit; under the mask it is read for names again, as it holds your words now
      const pm = [...c.messages].reverse().find(m => m.planMsg); if (pm) { pm.content[0].text = planText(p); pm.masked = false; }
      saveChats(); renderAll();
    } });
  const d = $('editor'), release = holdChat(id, 'plan'), done = () => { if (d.open) return; d.removeEventListener('close', done); release(); };
  d.addEventListener('close', done);
}
// The panel of the plan of the open chat, or the button in the top bar that brings it back. On a phone the panel is one
// line under the top bar, which unfolds on a tap and pushes the chat down instead of lying over it (index.html: modes);
// it opens folded. unfolded: the chat whose panel is unfolded there.
let unfolded = null;
const stateWords = (p, mine) => p.state === 'paused' ? (mine ? ' · pausing after this step' : ' · paused') : p.state === 'draft' ? ' · not started' : '';
export function paintPlan() {
  const box = $('planPanel'), btn = $('planBtn'), c = current(), p = c && c.plan, mine = !!c && planRunning === c.id;
  // The control that has the focus, read before the panel or its button is hidden (here, or by the news of another device):
  // found again by its key (data-key) once the panel is drawn anew. The button stands for Hide, which takes its place.
  const had = document.activeElement, back = box.contains(had) ? had.dataset.key || '-' : had === btn ? 'hide' : '';
  if (p && !mine) {                                                           // after a reload or on another device
    if (p.state === 'running') p.state = 'paused';
    p.steps.forEach(s => { if (s.status === 'running') s.status = 'todo'; });
  }
  const show = !!(p && !p.hidden);
  box.hidden = !show; btn.hidden = !(p && p.hidden); $('main').classList.toggle('has-plan', show);
  if (p && p.hidden) {
    const d = p.steps.filter(s => s.status === 'done').length;
    btn.innerHTML = I.list + `<span id="planBtnCount">Work plan ${d}/${p.steps.length}</span>`;
  }
  // A panel that goes, or a button that goes with its plan, hands the focus to the button that brings the panel back, or
  // else to the message box (on a phone to nothing, so that its keyboard stays down).
  if (!show) {
    if (!back || (had === btn && !btn.hidden)) return;
    if (!btn.hidden) btn.focus({ preventScroll: true }); else if (!isSmall()) $('input').focus({ preventScroll: true });
    return;
  }
  // The panel is drawn anew for every change: a step that starts or ends, a button that is used. The button that had the
  // focus gets it back, or else the button that takes its place: the first one of the panel that shows. So the keyboard
  // and a screen reader keep their place.
  box.textContent = '';
  // The plan as it is when a button is used: a sync may have put a new copy of the chat in place meanwhile.
  const now = () => (planChat(c.id) || c).plan || p, again = fn => () => { const q = now(); fn(q); saveChats(); paintPlan(); };
  const done = p.steps.filter(s => s.status === 'done').length, n = p.steps.length, at = mine ? p.steps.findIndex(s => s.status === 'running') : -1, open = unfolded === c.id;
  box.classList.toggle('is-open', open);
  const fold = el('button', 'plan-fold'), words = el('span');
  fold.type = 'button'; fold.dataset.key = 'fold'; fold.setAttribute('aria-expanded', String(open)); fold.setAttribute('aria-controls', 'planBody');
  words.textContent = at >= 0 ? `Work plan · step ${at + 1} of ${n}: ${p.steps[at].title}` : `Work plan · ${done} of ${n} done${stateWords(p, mine)}`;
  fold.append(words); fold.insertAdjacentHTML('beforeend', I.chev);
  fold.addEventListener('click', () => { unfolded = unfolded === c.id ? null : c.id; paintPlan(); });
  const body = el('div', 'plan-body'); body.id = 'planBody';
  const head = el('div', 'plan-head'), h = el('h3'); h.textContent = 'Work plan'; h.title = p.title;
  // Hide gives the focus to the button that shows the panel again, which stands in its place.
  const x = el('button', 'icon-btn', I.x); x.dataset.key = 'hide'; x.setAttribute('aria-label', 'Hide the work plan');
  x.addEventListener('click', () => { again(q => { q.hidden = true; })(); if (!$('planBtn').hidden) $('planBtn').focus(); });
  head.append(h, x); body.appendChild(head);
  const sub = el('p', 'plan-sub'); sub.textContent = `${p.title} · ${done} of ${n} done${stateWords(p, mine)}`; body.appendChild(sub);
  const why = p.why && p.state === 'paused' && !mine;
  if (why) { const w = el('p', 'plan-why'); w.id = 'planWhy'; w.textContent = p.why.text; body.appendChild(w); }
  const ul = el('ul', 'plan-steps');
  let first = 0;
  const lastDone = p.steps.map(s => s.status).lastIndexOf('done');
  if (!p.showAll && lastDone > 2) first = lastDone - 1;                    // keep the list short: older finished steps fold away
  if (first > 0) { const more = el('button', 'plan-more'); more.dataset.key = 'more'; more.textContent = `${first} earlier step${first === 1 ? '' : 's'}`; more.addEventListener('click', again(q => { q.showAll = true; })); ul.appendChild(more); }
  p.steps.slice(first).forEach(s => {
    const li = el('li', 'plan-step ' + s.status), dot = el('span', 'dot', s.status === 'done' ? I.check : s.status === 'running' ? '<span class="live-dot"></span>' : '');
    const t = el('span'); t.textContent = s.title; if (s.detail) t.title = s.detail;
    li.append(dot, t); ul.appendChild(li);
  });
  if (p.showAll && lastDone > 2) { const less = el('button', 'plan-more'); less.dataset.key = 'more'; less.textContent = 'Fold finished steps'; less.addEventListener('click', again(q => { q.showAll = false; })); ul.appendChild(less); }
  body.appendChild(ul);
  const acts = el('div', 'plan-actions'), b = (label, cls, fn) => { const k = el('button', 'btn btn-small ' + (cls || '')); k.type = 'button'; k.dataset.key = label; k.textContent = label; k.addEventListener('click', fn); acts.appendChild(k); return k; };
  // A plan that is taken away takes its panel along: the focus goes to the message box (on a phone nowhere, so that its
  // keyboard stays down).
  const drop = () => { const cc = planChat(c.id) || c; delete cc.plan; saveChats(); renderAll(); if (!isSmall()) $('input').focus(); };
  if (mine) {
    if (p.state === 'running') b('Pause after this step', '', () => { again(q => { q.state = 'paused'; })(); toast('The plan pauses when this step is finished'); });
    else b('Keep going', 'btn-primary', again(q => { q.state = 'running'; }));
  } else if (p.state !== 'done') {
    const go = b(p.state === 'draft' ? 'Start' : 'Continue', 'btn-primary', () => runPlan(c));
    b('Edit steps', '', () => editPlan(planChat(c.id) || c));
    b(p.state === 'draft' ? 'Cancel' : 'Stop plan', '', drop);
    // Above the buttons, what Start or Continue will ask, what that costs by the steps done, and where the run will pause.
    // A screen reader hears it with the button, after why the plan paused. A budget changed meanwhile shows here at the
    // next drawing; the run itself reads the settings of the moment (runPlan).
    const left = p.steps.filter(s => s.status !== 'done').length, over = !(PROVIDERS[S.provider] || {}).onDevice && !!pastBudget();
    const line = costLine({ left, per: requestsPerStep(), price: priceLeft(c, left), limit: limitOf(S.planLimit), over, extra: namesChat(c) ? 1 : 0 });
    if (line) {
      const cost = el('p', 'plan-cost'); cost.id = 'planCost'; cost.textContent = line; body.appendChild(cost);
      go.setAttribute('aria-describedby', why ? 'planWhy planCost' : 'planCost');
    }
  } else b('Remove plan', '', drop);
  body.appendChild(acts);
  box.append(fold, body);
  if (back) {
    const to = [box.querySelector(`[data-key="${CSS.escape(back)}"]`), box.querySelector('.plan-actions button'), fold, x].find(n => n && n.getClientRects().length);
    if (to) to.focus({ preventScroll: true });
  }
}
// What a step asks changes with Multi-agent, which draws nothing of the plan itself (features/council.js): the line above
// Start or Continue is drawn again at once. A registration: nothing is drawn while the module loads.
onCountChange(paintPlan);
// The button that shows how far a plan is while its panel is put away brings the panel back. Its name says what it does;
// its text says how far the plan is, and a screen reader reads that text too, as its description.
export function wirePlanButton() {
  const b = $('planBtn'); b.setAttribute('aria-label', 'Show the work plan'); b.setAttribute('aria-describedby', 'planBtnCount');
  // The panel takes its place, and the focus with it: its first button that shows.
  b.addEventListener('click', () => {
    const c = current(); if (!(c && c.plan)) return;
    c.plan.hidden = false; saveChats(); paintPlan();
    const to = [...$('planPanel').querySelectorAll('button')].find(n => n.getClientRects().length); if (to) to.focus();
  });
}
// The line of the + menu that opens the menu of Work plan.
export const planEntry = () => ({ label: 'Work plan', sub: 'Big tasks are split into steps and done one by one', icon: I.list, right: S.planMode ? 'On' : '', menu: true, run: openPlanMenu });
// Work plan as a pill above the message box. A private chat is answered without a plan (chat/send.js): there the pill is
// greyed out and says so.
export const planPill = ({ chat }) => {
  if (!S.planMode) return null;
  const priv = chat ? !!chat.private : !!app.privateNext;
  return { text: 'Work plan', off: priv,
    title: priv ? 'A private chat is answered without a work plan' : 'Your request is turned into a plan of steps that are done one by one',
    remove() { S.planMode = false; saveSettings(); renderModes(); } };
};
// The / command that switches Work plan.
export const planCommand = { name: 'plan', note: 'turn Work plan on or off', run: () => { S.planMode = !S.planMode; saveSettings(); renderModes(); toast(S.planMode ? 'Work plan on' : 'Work plan off'); } };
export function openPlanMenu() {
  subMenu([
    { label: 'Work plan', sub: 'Your request becomes a plan of steps, done one by one', icon: I.list, on: !!S.planMode, run: () => { S.planMode = !S.planMode; saveSettings(); renderModes(); openPlanMenu(); } },
    { label: 'Let me check the plan first', sub: 'Start the steps yourself, after editing them if you like', icon: I.pen, on: !!S.planReview, run: () => { S.planReview = !S.planReview; saveSettings(); openPlanMenu(); } },
  ], { note: planNoteText() });
}
// What a plan of 10 steps asks: a request per step, the plan's own, and with Multi-agent on the agents' at every step; the
// rounds of commands, which no line can count before a step runs; and where it pauses (Settings › Modes › Work plan ›
// Pause after).
function planNoteText() {
  const per = requestsPerStep();
  return `Good for big jobs, like answering a long list of questions in batches. Each step is its own reply, with the whole conversation so far, so a plan of 10 steps costs about ${10 * per + 1} requests${per > 1 ? ', as Multi-agent discusses every step' : ''}. A step that runs commands asks once more for each round of them. It pauses at ${limitOf(S.planLimit)} requests, and Continue goes on. Small requests are simply answered.`;
}
// Its part of Settings (Modes › Work plan): the same two switches as its menu, and the limit of requests a run asks before
// it pauses, which the line above Start and Continue says at once.
const PLAN_ON = { label: 'Work plan', el: { id: 'planOn' }, get: () => !!S.planMode, set: v => { S.planMode = !!v; renderModes(); } };
const PLAN_REVIEW = { label: 'Let me check the plan first', el: { id: 'planReview' }, get: () => !!S.planReview, set: v => { S.planReview = !!v; } };
const PLAN_LIMIT = { label: 'Pause after', el: { id: 'planLimit' }, get: () => limitOf(S.planLimit), set: v => { S.planLimit = limitOf(v); paintPlan(); } };
function fillPlan(box) {
  box.textContent = '';
  const on = switchEl({ id: 'planOn', checked: !!S.planMode, onChange: v => saveSetting(PLAN_ON, v) });
  box.appendChild(settingRow({ name: 'Work plan', desc: 'Big requests become a plan of steps, done one by one. Each step is a request, and with Multi-agent on every agent asks in every round too.', control: on }).row);
  box.appendChild(settingRow({ name: 'Let me check the plan first', desc: 'You start the steps yourself, after editing them if you like.', sub: on,
    control: switchEl({ id: 'planReview', checked: !!S.planReview, onChange: v => saveSetting(PLAN_REVIEW, v) }) }).row);
  box.appendChild(settingRow({ name: 'Pause after', sub: on,
    desc: "The plan pauses before it would ask more requests than this in one go, and when this month's costs are over your budget (Usage & costs). A step is never cut short, so one that runs commands can go past it. Continue goes on.",
    control: selectEl({ id: 'planLimit', value: limitOf(S.planLimit), options: PLAN_LIMITS.map(k => [k, `${k} requests`]), onChange: v => saveSetting(PLAN_LIMIT, v) }) }).row);
}
export const planSettings = { box: 'setPlan', holds: ['planOn', 'planReview', 'planLimit'], fill: fillPlan };
