// Scheduled tasks, which the Sleutel server runs on its own.
import { $, el, uid } from '../core/dom.js';
import { PROVIDERS, SERVER_PIDS } from '../core/providers.js';
import { app } from '../core/app.js';
import { ready, S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { pbtn } from '../ui/panel.js';
import { modelName } from '../chat/models.js';
import { openChat } from '../ui/navigation.js';
import { bestModel } from './council.js';
import { openSettingsAt, refreshPart } from '../ui/settings-pages.js';
import { openEditor } from '../ui/editor.js';

let taskList = [];
const DAYN = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
function parseRepeat(t) {
  t = String(t || '').toLowerCase().trim();
  if (!t || /elke dag|iedere dag|dagelijks|daily|every ?day/.test(t)) return { repeat: 'daily' };
  if (/werkdag|weekday/.test(t)) return { repeat: 'weekdays' };
  if (/weekend/.test(t)) return { repeat: 'weekend' };
  if (/uur|hour/.test(t)) return { repeat: 'hourly' };
  if (/eenmalig|once|één keer|1 keer|een keer/.test(t)) return { repeat: 'once' };
  const map = { ma: 1, maa: 1, mon: 1, di: 2, din: 2, tue: 2, wo: 3, woe: 3, wed: 3, do: 4, don: 4, thu: 4, vr: 5, vri: 5, fri: 5, za: 6, zat: 6, sat: 6, zo: 7, zon: 7, sun: 7 };
  const days = [...new Set((t.match(/\p{L}+/gu) || []).map(w => map[w.slice(0, 3)] || map[w.slice(0, 2)]).filter(Boolean))].sort();
  return days.length ? { repeat: 'weekly', days } : null;
}
const repeatText = t => ({ daily: 'every day', weekdays: 'on weekdays', weekend: 'in the weekend', hourly: 'every hour', once: 'once' }[t.repeat] || 'on ' + (t.days || []).map(d => DAYN[d]).join(', ')) + (t.repeat === 'hourly' ? ` at :${String(t.time).split(':')[1]}` : ` at ${t.time}`);
const repeatInput = t => !t ? 'every day' : ({ daily: 'every day', weekdays: 'weekdays', weekend: 'weekend', hourly: 'every hour', once: 'once' }[t.repeat] || (t.days || []).map(d => DAYN[d]).join(', '));
function tasksBlocked() {
  if (!SYNC.on()) return 'Scheduled tasks run on the Sleutel server. Open Sleutel through its own web address (sleutel.schreiffaut.be) and sign in.';
  if (S.lock) return 'Encryption is on, so the server cannot use your API key and cannot run tasks. Turn encryption off in Settings to use scheduled tasks.';
  return '';
}
async function saveTasks() { const j = await SYNC.api('PUT', '/tasks', { tasks: taskList }); taskList = j.tasks || []; }
function editTask(t) {
  const prov = SERVER_PIDS.includes(S.provider) ? S.provider : SERVER_PIDS.find(ready);      // the server calls only these itself
  // The server does a task without your local model, so the privacy mask does not cover what it should do.
  const svc = PROVIDERS[t ? t.provider : prov], unmasked = S.mask.on ? `The privacy mask does not cover this: the server sends it to ${svc ? svc.name : 'an AI service'} as you write it.` : '';
  openEditor({ title: t ? 'Edit task' : 'New scheduled task', saveLabel: t ? 'Save task' : 'Create task',
    values: t ? { title: t.title, prompt: t.prompt, time: t.time, when: repeatInput(t), web: t.web === false ? 'no' : 'yes' } : { time: '07:30', when: 'weekdays', web: 'yes' },
    fields: [{ id: 'title', label: 'Name', placeholder: 'Morning news' },
      { id: 'prompt', label: 'What Sleutel should do', type: 'textarea', placeholder: 'Find the most important news about Cloudflare, Docker and Pterodactyl from the last 24 hours and summarize it in 5 points with links.', help: unmasked },
      { id: 'time', label: 'Time', type: 'time' },
      { id: 'when', label: 'Repeat', placeholder: 'every day / weekdays / weekend / Mon, Wed, Fri / every hour / once', help: 'Days can be written as Mon, Tue, Wed, Thu, Fri, Sat, Sun.' },
      { id: 'web', label: 'Search the web (yes / no)', placeholder: 'yes', help: `Uses ${t ? modelName(t.provider, t.model) : modelName(prov, prov === S.provider ? S.model : bestModel(prov))}. The result is added to the chat of this task, with a dot in the sidebar.` }],
    onDelete: t ? async () => { taskList = taskList.filter(x => x !== t); try { await saveTasks(); } catch {} openTasks(); } : null,
    onSave: v => {
      if (!v.title) return 'Give the task a name.'; if (!v.prompt) return 'Write what Sleutel should do.';
      const r = parseRepeat(v.when); if (!r) return 'Write when, for example "weekdays" or "Mon, Wed, Fri".';
      if (!/^\d{1,2}:\d{2}$/.test(v.time || '')) return 'Pick a time.';
      if (!t && !prov) return 'Add an API key for Claude, OpenAI or DeepSeek first.';
      const x = t || { id: uid(), provider: prov, model: prov === S.provider ? S.model : bestModel(prov), enabled: true, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Brussels' };
      Object.assign(x, { title: v.title, prompt: v.prompt, time: v.time, repeat: r.repeat, days: r.days || [], web: !/^n/i.test(v.web || 'yes') });
      if (!x.chatId) x.chatId = ('task' + x.id).slice(0, 60);
      if (!t) taskList.push(x);
      saveTasks().then(() => { toast('Task saved'); openTasks(); }).catch(() => toast('The task could not be saved. Try again.'));
    } });
}
export function openTasks() { openSettingsAt(tasksSettings.box); }
export const tasksCommand = { name: 'tasks', note: 'scheduled tasks', run: () => openTasks() };
// What this feature has in Settings (Scheduled tasks): a box that is filled by fillTasks every time its page is shown.
export const tasksSettings = { box: 'setTasks', fill: fillTasks };
const openTaskChat = t => { $('settings').close(); const c = app.chats.find(x => x.id === t.chatId); if (c) openChat(c.id); else toast('The chat appears after the first run.'); };
const pauseTask = async t => { t.enabled = !t.enabled; try { await saveTasks(); } catch {} openTasks(); };
async function deleteTask(t) {
  if (!(await confirmDialog('Delete this task?', `“${t.title}” and what it should do are removed from the server. The chat with its results stays.`, 'Delete task'))) return;
  const before = taskList; taskList = taskList.filter(x => x !== t);
  try { await saveTasks(); toast('Task deleted'); } catch { taskList = before; toast('The task could not be deleted. Try again.'); }
  openTasks();
}
// With encryption on, the server runs no task, but the tasks are still there and what they should do is readable on
// the server: they are listed to be paused or deleted. Changing them would write readable text again, so not that.
function lockedTasks(box) {
  if (!taskList.length) return;
  const p = el('p', 'pn-note'); p.textContent = 'What these tasks should do is kept readable on the server until you delete them.'; box.appendChild(p);
  taskList.forEach(t => {
    const row = el('div', 'pn-row'), main = el('div', 'pn-main'), b = el('b'), s = el('span'), acts = el('div', 'pn-acts');
    b.textContent = t.title + (t.enabled ? '' : ' (paused)'); s.textContent = `${repeatText(t)} · ${modelName(t.provider, t.model)}`; main.append(b, s);
    acts.append(pbtn('Open chat', () => openTaskChat(t)), pbtn(t.enabled ? 'Pause' : 'Resume', () => pauseTask(t)), pbtn('Delete', () => deleteTask(t), 'btn btn-danger'));
    row.append(main, acts); box.appendChild(row);
  });
}
export async function fillTasks(box) {
  const blocked = tasksBlocked(), locked = SYNC.on() && !!S.lock;
  box.textContent = ''; const p0 = el('p', 'pn-note'); p0.textContent = blocked || 'Loading…'; box.appendChild(p0);
  if (blocked && !locked) return;
  try { taskList = (await SYNC.api('GET', '/tasks')).tasks || []; } catch { if (!locked) p0.textContent = 'The server could not be reached.'; return; }
  if (locked) { box.textContent = ''; box.appendChild(p0); lockedTasks(box); return; }      // drawn anew, as below: two fills at once give one list
  box.textContent = '';
  (body => {
    const p = el('p', 'pn-note'); p.textContent = 'Sleutel does these on the server at the set time, also when your devices are off. Each result is added to the chat of the task.'; body.appendChild(p);
    if (S.mask.on) { const m = el('p', 'pn-note'); m.textContent = 'The privacy mask does not cover scheduled tasks: the server does them without your local model, so what a task should do goes to its AI service as you wrote it.'; body.appendChild(m); }
    if (!taskList.length) { const e = el('p', 'pn-note'); e.textContent = 'No tasks yet.'; body.appendChild(e); }
    taskList.forEach(t => {
      const row = el('div', 'pn-row'), main = el('div', 'pn-main'), b = el('b'), s = el('span'), s2 = el('span'), acts = el('div', 'pn-acts');
      b.textContent = t.title + (t.enabled ? '' : ' (paused)');
      s.textContent = `${repeatText(t)} · ${modelName(t.provider, t.model)}${t.web !== false ? ' · web search' : ''}`;
      s2.textContent = [t.nextRun && t.enabled ? `next: ${new Date(t.nextRun).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : '', t.lastResult ? `last: ${t.lastResult === 'ok' ? 'done' : t.lastResult === 'running' ? 'running now…' : t.lastResult}` : ''].filter(Boolean).join(' · ');
      main.append(b, s, s2);
      acts.append(pbtn('Run now', async e => { const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Running…';
          try {
            await SYNC.api('POST', `/tasks/${t.id}/run`, {});
            let x = null; for (let k = 0; k < 60; k++) { await new Promise(r => setTimeout(r, k < 5 ? 1000 : 4000)); x = ((await SYNC.api('GET', '/tasks')).tasks || []).find(y => y.id === t.id); if (!x || x.lastResult !== 'running') break; }
            toast(!x || x.lastResult === 'running' ? 'Still running. The result will appear in the chat of the task.' : x.lastResult === 'ok' ? 'Done. The result is in the chat of the task.' : `The task failed: ${x.lastResult.replace(/^error: /, '')}`);
            await SYNC.pull();
          } catch { toast('The server could not be reached.'); }
          refreshPart(tasksSettings.box); }),
        pbtn('Open chat', () => openTaskChat(t)),
        pbtn(t.enabled ? 'Pause' : 'Resume', () => pauseTask(t)),
        pbtn('Edit', () => editTask(t)));
      row.append(main, acts); body.appendChild(row);
    });
    const foot = el('div', 'pn-foot'); foot.appendChild(pbtn('New task', () => editTask(null), 'btn btn-primary')); body.appendChild(foot);
  })(box);
}
