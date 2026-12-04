// Scheduled tasks, which the Sleutel server runs on its own.
import { $, el, uid } from '../core/dom.js';
import { keyOfModel, PIDS, PROVIDERS, toolsOk } from '../core/providers.js';
import { app } from '../core/app.js';
import { ready, S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { pbtn } from '../ui/panel.js';
import { modelList, modelName } from '../chat/models.js';
import { openChat } from '../ui/navigation.js';
import { bestModel } from './council.js';
import { openSettingsTab, refreshTab, setTab } from '../ui/settings-pages.js';
import { openEditor } from '../ui/editor.js';
import { DAYS, formOf, scheduleOf, scheduleText } from './task-schedule.js';

let taskList = [];
function tasksBlocked() {
  if (!SYNC.on()) return 'Scheduled tasks run on the Sleutel server. Open Sleutel through its own web address (sleutel.schreiffaut.be) and sign in.';
  if (S.lock) return 'Encryption is on, so the server cannot use your API key and cannot run tasks. Turn encryption off in Settings to use scheduled tasks.';
  return '';
}
// Every change to the tasks goes through here. The server keeps the list and takes it back whole, so a change is made
// to the list as the server has it at that moment, to the task with that id: the row or the editor it comes from may
// have been drawn from a list that was loaded again since (Run now does that), and another device may have added,
// changed or deleted a task in the meantime. change(list) changes the list in place and gives false when there is
// nothing to send, because the task it is about is no longer there. Gives whether the list was sent.
async function changeTasks(change) {
  const list = (await SYNC.api('GET', '/tasks')).tasks || [];
  if (change(list) === false) return false;
  taskList = (await SYNC.api('PUT', '/tasks', { tasks: list })).tasks || [];
  return true;
}
const changeTask = (id, change) => changeTasks(list => { const x = list.find(y => y.id === id); if (!x) return false; change(x); });
// The models a task can use: those a chat can use, of the services the server can ask too (a model on the user's own
// computer is out of its reach). The model the task has stays in the list, also when it is not offered any more, so
// that saving the task does not change its model unasked. Values are "service::model".
function modelOptions(t) {
  const opts = [];
  for (const p of PIDS) if (ready(p)) for (const m of modelList(p)) opts.push([keyOfModel(p, m.id), `${PROVIDERS[p].name} · ${m.name}`]);
  const own = t && keyOfModel(t.provider, t.model);
  if (own && !opts.some(([v]) => v === own)) opts.unshift([own, `${PROVIDERS[t.provider] ? PROVIDERS[t.provider].name : t.provider} · ${modelName(t.provider, t.model) || t.model}${ready(t.provider) ? '' : ' (no key saved)'}`]);
  return opts;
}
const serviceOf = value => String(value || '').split('::')[0];
// t: the task as its row showed it, or nothing for a new one. Only its id is used to save: see changeTasks. What the
// editor does not show (the history, the next run, the chat) is the server's, and stays as it is.
function editTask(t) {
  const prov = S.provider === 'local' ? PIDS.find(ready) : S.provider, form = formOf(t);
  openEditor({ title: t ? 'Edit task' : 'New scheduled task', saveLabel: t ? 'Save task' : 'Create task',
    values: { title: t ? t.title : '', prompt: t ? t.prompt : '', model: t ? keyOfModel(t.provider, t.model) : keyOfModel(prov, prov === S.provider ? S.model : bestModel(prov)),
      web: t ? t.web !== false : true, repeat: form.kind, time: form.time, days: form.days.map(String) },
    fields: [{ id: 'title', label: 'Name', placeholder: 'Morning news' },
      { id: 'prompt', label: 'What Sleutel should do', type: 'textarea', placeholder: 'Find the most important news about Cloudflare, Docker and Pterodactyl from the last 24 hours and summarize it in 5 points with links.' },
      { id: 'model', label: 'Model', type: 'select', options: modelOptions(t), help: 'The result is added to the chat of this task, with a dot in the sidebar.' },
      { id: 'web', label: 'Search the web', type: 'checkbox', show: v => toolsOk(serviceOf(v.model)) },
      ...(form.sure ? [] : [{ id: 'unsure', type: 'note', label: `This task was saved to run ${form.as}, which this editor cannot show for certain. Its days stay as they are until you tick some or pick another repeat.` }]),
      { id: 'repeat', label: 'Repeat', type: 'select', half: true, options: [['days', 'On the days below'], ['hourly', 'Every hour'], ['once', 'Once']] },
      { id: 'time', label: 'Time', type: 'time', half: true },
      { id: 'hourly', type: 'note', label: 'Every hour at the minutes of this time: 08:20 runs at twenty past every hour.', show: v => v.repeat === 'hourly' },
      { id: 'days', label: 'Days', type: 'checks', options: DAYS.map((d, i) => [String(i + 1), d]), show: v => v.repeat === 'days' }],
    onDelete: t ? () => deleteTask(t) : null,
    onSave: v => {
      if (!v.title) return 'Give the task a name.'; if (!v.prompt) return 'Write what Sleutel should do.';
      if (!/^\d{1,2}:\d{2}$/.test(v.time || '')) return 'Pick a time.';
      if (v.repeat === 'days' && !v.days.length && form.sure) return 'Tick at least one day.';
      if (!v.model) return 'Add an API key for Claude, OpenAI or DeepSeek first.';
      const provider = serviceOf(v.model), fields = { title: v.title, prompt: v.prompt, provider, model: v.model.slice(provider.length + 2), web: v.web,
        ...scheduleOf({ kind: v.repeat, days: v.days.map(Number), time: v.time }, t) };
      const chatOf = x => { if (!x.chatId) x.chatId = ('task' + x.id).slice(0, 60); };
      const saved = t ? changeTask(t.id, x => { Object.assign(x, fields); chatOf(x); })
        : changeTasks(list => { const x = { id: uid(), enabled: true, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Brussels', ...fields }; chatOf(x); list.push(x); });
      saved.then(sent => { toast(sent ? 'Task saved' : 'This task was deleted in the meantime, so the change was not saved.'); openTasks(); }).catch(() => toast('The task could not be saved. Try again.'));
    } });
}
// Whether the row of a task says that it searches the web: only a service that can search does.
const searches = t => t.web !== false && toolsOk(t.provider);
export function openTasks() { openSettingsTab('auto'); }
export const tasksCommand = { name: 'tasks', note: 'scheduled tasks', run: () => openTasks() };
// What this feature has in Settings: a box under its own heading, filled by fillTasks.
export const tasksSettings = { heading: 'Scheduled tasks', box: 'setTasks', fill: fillTasks };
const openTaskChat = t => { $('settings').close(); const c = app.chats.find(x => x.id === t.chatId); if (c) openChat(c.id); else toast('The chat appears after the first run.'); };
// Pause and Resume do what the row said, whatever another device did with the task since the row was drawn.
const pauseTask = async t => { try { await changeTask(t.id, x => { x.enabled = !t.enabled; }); } catch {} openTasks(); };
async function deleteTask(t) {
  if (!(await confirmDialog('Delete this task?', `“${t.title}” and what it should do are removed from the server. The chat with its results stays.`, 'Delete task'))) return;
  // A task that is no longer there is deleted already.
  try { await changeTasks(list => { const i = list.findIndex(x => x.id === t.id); if (i < 0) return false; list.splice(i, 1); }); toast('Task deleted'); }
  catch { toast('The task could not be deleted. Try again.'); }
  openTasks();
}
// With encryption on, the server runs no task, but the tasks are still there and what they should do is readable on
// the server: they are listed to be paused or deleted. Changing them would write readable text again, so not that.
function lockedTasks(box) {
  if (!taskList.length) return;
  const p = el('p', 'pn-note'); p.textContent = 'What these tasks should do is kept readable on the server until you delete them.'; box.appendChild(p);
  taskList.forEach(t => {
    const row = el('div', 'pn-row'), main = el('div', 'pn-main'), b = el('b'), s = el('span'), acts = el('div', 'pn-acts');
    b.textContent = t.title + (t.enabled ? '' : ' (paused)'); s.textContent = `${scheduleText(t)} · ${modelName(t.provider, t.model)}`; main.append(b, s);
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
    if (!taskList.length) { const e = el('p', 'pn-note'); e.textContent = 'No tasks yet.'; body.appendChild(e); }
    taskList.forEach(t => {
      const row = el('div', 'pn-row'), main = el('div', 'pn-main'), b = el('b'), s = el('span'), s2 = el('span'), acts = el('div', 'pn-acts');
      b.textContent = t.title + (t.enabled ? '' : ' (paused)');
      s.textContent = `${scheduleText(t)} · ${modelName(t.provider, t.model)}${searches(t) ? ' · web search' : ''}`;
      s2.textContent = [t.nextRun && t.enabled ? `next: ${new Date(t.nextRun).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : '', t.lastResult ? `last: ${t.lastResult === 'ok' ? 'done' : t.lastResult === 'running' ? 'running now…' : t.lastResult}` : ''].filter(Boolean).join(' · ');
      main.append(b, s, s2);
      acts.append(pbtn('Run now', async e => { const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'Running…';
          try {
            await SYNC.api('POST', `/tasks/${t.id}/run`, {});
            let x = null; for (let k = 0; k < 60; k++) { await new Promise(r => setTimeout(r, k < 5 ? 1000 : 4000)); x = ((await SYNC.api('GET', '/tasks')).tasks || []).find(y => y.id === t.id); if (!x || x.lastResult !== 'running') break; }
            toast(!x || x.lastResult === 'running' ? 'Still running. The result will appear in the chat of the task.' : x.lastResult === 'ok' ? 'Done. The result is in the chat of the task.' : `The task failed: ${x.lastResult.replace(/^error: /, '')}`);
            await SYNC.pull();
          } catch { toast('The server could not be reached.'); }
          if ($('settings').open && setTab === 'auto') refreshTab(); }),
        pbtn('Open chat', () => openTaskChat(t)),
        pbtn(t.enabled ? 'Pause' : 'Resume', () => pauseTask(t)),
        pbtn('Edit', () => editTask(t)));
      row.append(main, acts); body.appendChild(row);
    });
    const foot = el('div', 'pn-foot'); foot.appendChild(pbtn('New task', () => editTask(null), 'btn btn-primary')); body.appendChild(foot);
  })(box);
}
