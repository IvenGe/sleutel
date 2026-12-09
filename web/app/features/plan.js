// The work plan: a large task is split into steps that run one after the other.
import { I } from '../core/icons.js';
import { $, el } from '../core/dom.js';
import { app } from '../core/app.js';
import { S } from '../core/settings.js';
import { answerOf, current, plainText } from '../core/chats.js';
import { saveChats, saveSettings } from '../core/save.js';
import { toast } from '../ui/toast.js';
import { runAssistant } from '../chat/send.js';
import { renderThread, toBottom } from '../ui/thread.js';
import { renderAll } from '../ui/navigation.js';
import { markRead, markSeen, maskCount, maskFiles, maskLabel, maskOn, maskText, readAll, readForNames, unmaskText } from './mask.js';
import { askOnce } from './council.js';
import { openEditor } from '../ui/editor.js';
import { subMenu } from '../ui/plusmenu.js';
import { renderModes } from '../ui/modes.js';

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
  chat.messages.push(msg); app.streaming = { controller, chatId: chat.id }; $('thread').setAttribute('aria-busy', 'true');
  renderAll(); if (S.look?.scrollOnSend !== false) toBottom();
  let plan = null, note = '';
  try {
    // Under the mask the local model reads the conversation, its files and your own instructions for names before the
    // plan is asked for on a service (features/mask.js readForNames). A PDF is read on this device first.
    if (masked) {
      const say = t => { shield.reason = t; renderThread(); };
      await maskFiles(chat, chat, say);
      note = await readForNames(chat, controller.signal, { msgs: chat.messages, mine: [S.system], files: true, say });
      const before = maskCount(chat);
      [...chat.messages.filter(m => !m.pending).flatMap(m => [plainText(m), ...m.content.filter(b => b.type === 'text' && b.fileName).map(b => b.text)]), S.system].forEach(t => maskText(chat, t));
      const now = maskCount(chat);
      Object.assign(shield, { label: maskLabel(now), reason: [now > before ? `${now - before} new` : '', note].filter(Boolean).join(', '), done: true });
      msg.steps.push(making); renderThread();
    }
    const raw = await askOnce(chat, chat, S.provider, S.model, [S.system.trim(), PLAN_PROMPT].filter(Boolean).join('\n\n'), controller.signal);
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
  if (plan.state !== 'draft') await runPlan(chat);
}
async function runPlan(chat) {
  const p = chat.plan; if (!p || planRunning || app.streaming) return;
  p.state = 'running'; p.hidden = false; planRunning = chat.id; saveChats(); paintPlan();
  try {
    for (let i = 0; i < p.steps.length; i++) {
      const st = p.steps[i];
      if (st.status === 'done') continue;
      if (p.state !== 'running' || !app.chats.includes(chat)) break;
      st.status = 'running'; paintPlan();
      const q = { role: 'user', planStep: i + 1, content: [{ type: 'text', text: `Step ${i + 1} of ${p.steps.length}: ${st.title}${st.detail ? '\n' + st.detail : ''}` }] };
      chat.messages.push(st.masked ? markRead(q) : q);                    // a step the service wrote under the mask is not read for names (makePlan)
      await runAssistant(chat, { planNote: planNote(p, i) });
      const last = chat.messages[chat.messages.length - 1];
      if (!last || last.role !== 'assistant' || last.stopped || last.error || !answerOf(last).trim()) { st.status = last && last.error ? 'failed' : 'todo'; if (p.state === 'running') p.state = 'paused'; break; }
      st.status = 'done'; st.at = Date.now();
    }
    if (p.steps.every(s => s.status === 'done')) { p.state = 'done'; toast(`Work plan finished: ${p.steps.length} steps`); }
    else if (p.state === 'running') p.state = 'paused';
  } finally { planRunning = null; saveChats(); renderAll(); }
}
// For the questions on screen (lists that main.js gives to ui/message.js): the question of a step is marked as one,
// and an entry of its row wrapped in unlessPlanStep is left out. The plan wrote that question and counts its steps, so
// it gets no Edit button.
export const planStepClass = m => m.planStep && 'is-step';
export const unlessPlanStep = entry => ctx => !ctx.m.planStep && entry(ctx);
function editPlan(chat) {
  const p = chat.plan;
  openEditor({ title: 'Edit work plan', saveLabel: 'Save plan', values: { title: p.title, steps: p.steps.map(s => s.title + (s.detail ? ' — ' + s.detail : '')).join('\n') },
    fields: [{ id: 'title', label: 'Name of the job' }, { id: 'steps', label: 'Steps, one per line', type: 'textarea', help: 'Write "title — what to produce" to add detail. Steps that are already done stay done when you keep their line.' }],
    onSave: v => {
      const lines = v.steps.split('\n').map(x => x.trim()).filter(Boolean);
      if (!lines.length) return 'Give at least one step.';
      const old = new Map(p.steps.map(s => [s.title + (s.detail ? ' — ' + s.detail : ''), s]));
      p.steps = lines.slice(0, 40).map(l => old.get(l) || (([t, ...d]) => ({ title: t.trim(), detail: d.join(' — ').trim(), status: 'todo' }))(l.split(' — ')));
      p.title = v.title || p.title;
      if (p.state === 'done' && p.steps.some(s => s.status !== 'done')) p.state = 'paused';
      // the plan in the chat follows the edit; under the mask it is read for names again, as it holds your words now
      const pm = [...chat.messages].reverse().find(m => m.planMsg); if (pm) { pm.content[0].text = planText(p); pm.masked = false; }
      saveChats(); renderAll();
    } });
}
export function paintPlan() {
  const box = $('planPanel'), btn = $('planBtn'), c = current(), p = c && c.plan;
  if (p && p.state === 'running' && planRunning !== c.id) p.state = 'paused';      // after a reload or on another device
  const show = !!(p && !p.hidden);
  box.hidden = !show; btn.hidden = !(p && p.hidden); $('main').classList.toggle('has-plan', show);
  if (p && p.hidden) { const d = p.steps.filter(s => s.status === 'done').length; btn.innerHTML = I.list + `<span>Progress ${d}/${p.steps.length}</span>`; }
  if (!show) return;
  box.textContent = '';
  const done = p.steps.filter(s => s.status === 'done').length;
  const head = el('div', 'plan-head'), h = el('h3'); h.textContent = 'Progress'; h.title = p.title;
  const x = el('button', 'icon-btn', I.x); x.setAttribute('aria-label', 'Hide the work plan'); x.addEventListener('click', () => { p.hidden = true; saveChats(); paintPlan(); });
  head.append(h, x); box.appendChild(head);
  const sub = el('p', 'plan-sub'); sub.textContent = `${p.title} · ${done} of ${p.steps.length} done${p.state === 'paused' ? (planRunning === c.id ? ' · pausing after this step' : ' · paused') : p.state === 'draft' ? ' · not started' : ''}`; box.appendChild(sub);
  const ul = el('ul', 'plan-steps');
  let first = 0;
  const lastDone = p.steps.map(s => s.status).lastIndexOf('done');
  if (!p.showAll && lastDone > 2) first = lastDone - 1;                    // keep the list short: older finished steps fold away
  if (first > 0) { const more = el('button', 'plan-more'); more.textContent = `${first} earlier step${first === 1 ? '' : 's'}`; more.addEventListener('click', () => { p.showAll = true; paintPlan(); }); ul.appendChild(more); }
  p.steps.slice(first).forEach(s => {
    const li = el('li', 'plan-step ' + s.status), dot = el('span', 'dot', s.status === 'done' ? I.check : s.status === 'running' ? '<span class="live-dot"></span>' : '');
    const t = el('span'); t.textContent = s.title; if (s.detail) t.title = s.detail;
    li.append(dot, t); ul.appendChild(li);
  });
  if (p.showAll && lastDone > 2) { const less = el('button', 'plan-more'); less.textContent = 'Fold finished steps'; less.addEventListener('click', () => { p.showAll = false; paintPlan(); }); ul.appendChild(less); }
  box.appendChild(ul);
  const acts = el('div', 'plan-actions'), b = (label, cls, fn) => { const k = el('button', 'btn btn-small ' + (cls || '')); k.type = 'button'; k.textContent = label; k.addEventListener('click', fn); acts.appendChild(k); };
  if (planRunning === c.id) {
    if (p.state === 'running') b('Pause after this step', '', () => { p.state = 'paused'; saveChats(); paintPlan(); toast('The plan pauses when this step is finished'); });
    else b('Keep going', 'btn-primary', () => { p.state = 'running'; saveChats(); paintPlan(); });
  } else if (p.state !== 'done') {
    b(p.state === 'draft' ? 'Start' : 'Continue', 'btn-primary', () => runPlan(c));
    b('Edit steps', '', () => editPlan(c));
    b(p.state === 'draft' ? 'Cancel' : 'Stop plan', '', () => { delete c.plan; saveChats(); renderAll(); });
  } else b('Remove plan', '', () => { delete c.plan; saveChats(); renderAll(); });
  box.appendChild(acts);
}
// The button that shows how far a plan is while its panel is put away brings the panel back.
export function wirePlanButton() { $('planBtn').addEventListener('click', () => { const c = current(); if (c && c.plan) { c.plan.hidden = false; saveChats(); paintPlan(); } }); }
// The line of the + menu that opens the menu of Work plan.
export const planEntry = () => ({ label: 'Work plan', sub: 'Big tasks are split into steps and done one by one', icon: I.list, right: S.planMode ? 'On' : '', menu: true, run: openPlanMenu });
// Work plan as a pill above the message box.
export const planPill = () => S.planMode && { text: 'Work plan', title: 'Your request is turned into a plan of steps that are done one by one', remove() { S.planMode = false; saveSettings(); renderModes(); } };
// The / command that switches Work plan.
export const planCommand = { name: 'plan', note: 'turn Work plan on or off', run: () => { S.planMode = !S.planMode; saveSettings(); renderModes(); toast(S.planMode ? 'Work plan on' : 'Work plan off'); } };
export function openPlanMenu() {
  subMenu([
    { label: 'Work plan', sub: 'Your request becomes a plan of steps, done one by one', icon: I.list, checked: !!S.planMode, run: () => { S.planMode = !S.planMode; saveSettings(); renderModes(); openPlanMenu(); } },
    { label: 'Let me check the plan first', sub: 'Start the steps yourself, after editing them if you like', icon: I.pen, checked: !!S.planReview, run: () => { S.planReview = !S.planReview; saveSettings(); openPlanMenu(); } },
  ], { note: 'Good for big jobs, like answering a long list of questions in batches. Each step is its own reply, with the whole conversation so far, so a plan of 10 steps costs about 11 requests. Small requests are simply answered.' });
}
// Its part of Settings (Modes › Work plan). What it shows comes later; until then its section is left out.
export const planSettings = { box: 'setPlan' };
