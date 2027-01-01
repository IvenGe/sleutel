// Scheduled tasks, which the Sleutel server runs on its own: their list in Settings › Scheduled tasks, Run now, Run
// history, the mark on the page's button while a last run failed, and the editor, whose Repeat builds the schedule the
// server keeps and plans with (api/lib/tasks.js, api/lib/schedule.js) and whose Model picks what does the task.
import { $, el, uid } from '../core/dom.js';
import { keyOfModel, PROVIDERS, SERVER_PIDS, toolsOk } from '../core/providers.js';
import { app } from '../core/app.js';
import { ready, S } from '../core/settings.js';
import { SYNC } from '../core/sync.js';
import { serverWords } from '../core/server.js';
import { confirmDialog, toast } from '../ui/toast.js';
import { modelList, modelName } from '../chat/models.js';
import { openChat } from '../ui/navigation.js';
import { bestModel } from './council.js';
import { openSettingsAt, paintMarks, refreshPart } from '../ui/settings-pages.js';
import { openEditor } from '../ui/editor.js';
import { openPanel } from '../ui/panel.js';
import { closeTo } from '../ui/dialog.js';
import { sectionHead, setStatus, settingList } from '../ui/controls.js';
import { failedFor, runLine, runsOf } from './task-runs.js';

let taskList = [];
// The list as the server gave it last, and when: what the mark on the page's button counts (tasksMark).
let lastList = { tasks: [], at: 0 };
const heard = list => { lastList = { tasks: list, at: Date.now() }; return list; };

/* ---- the schedule ---- */
// The server keeps a schedule as repeat (daily, weekdays, weekend, hourly, once or weekly) and days (1 for Monday to 7
// for Sunday, for weekly), and plans every repeat but hourly on its days: weekdays and weekend on their own, any other
// on the days it has, or on every day when it has none. Each choice of Repeat builds one of these; a schedule that none
// of them builds (made through the API, or by an older Sleutel) is Custom, and is kept as it is.
const DAY = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const REPEAT = [['daily', 'Every day'], ['weekdays', 'Weekdays'], ['weekend', 'Weekend'], ['hourly', 'Every hour'], ['once', 'Once'], ['days', 'On these days']];
const daySet = days => [...new Set((Array.isArray(days) ? days : []).filter(d => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b);
// The schedule a choice of Repeat builds (days: for On these days).
const scheduleOf = (choice, days) => choice === 'days' ? { repeat: 'weekly', days: daySet(days) } : { repeat: choice, days: [] };
// The choice that builds this schedule, or 'custom'.
function choiceOf(t) {
  const days = Array.isArray(t.days) ? t.days : [];
  if (t.repeat === 'weekly') return daySet(days).length ? 'days' : 'custom';
  return ['daily', 'weekdays', 'weekend', 'hourly', 'once'].includes(t.repeat) && !days.length ? t.repeat : 'custom';
}
// The time as the time field shows it: '7:30' (the server takes it so) is 07:30, and a time that is none is the 08:00
// the server plans it at.
const timeOf = s => /^\d{1,2}:\d{2}$/.test(s || '') ? s.padStart(5, '0') : '08:00';
const listOf = names => names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] || '';
// When it runs, in words, without the time: 'every weekday', 'on Mon, Wed and Fri', 'every hour', 'once'.
function repeatWords(t) {
  if (t.repeat === 'hourly') return 'every hour';
  const days = t.repeat === 'weekdays' ? [1, 2, 3, 4, 5] : t.repeat === 'weekend' ? [6, 7] : daySet(t.days);
  const some = days.length > 0 && days.length < 7;
  if (t.repeat === 'once') return some ? `once, on the next ${days.map(d => DAY[d]).join(' or ')}` : 'once';
  if (!some) return 'every day';
  return String(days) === '1,2,3,4,5' ? 'every weekday' : 'on ' + listOf(days.map(d => DAY[d]));
}
// A time as this device writes it, the way the time field shows it too: 07:30 on a 24-hour clock, 07:30 AM on another.
const clock = (h, m) => new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
// With the time: 'every weekday at 07:30', 'every hour at :30'.
function whenText(t) {
  const time = timeOf(t.time);
  return t.repeat === 'hourly' ? `every hour at :${time.slice(3)}` : `${repeatWords(t)} at ${clock(+time.slice(0, 2), +time.slice(3))}`;
}
const upper = s => s.charAt(0).toUpperCase() + s.slice(1);
// A moment in words, on this device's clock: ['Today', '07:30'], ['Wed', '07:30'] in the coming week, else
// ['Wed 17 Dec', '07:30'], with the year when it is not this year's: ['Mon 30 Mar 2026', '09:00'].
function dayTime(ms, now = Date.now()) {
  const d = new Date(ms), at = clock(d.getHours(), d.getMinutes()), name = DAY[d.getDay() || 7];
  const days = Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5);
  const year = d.getFullYear() !== new Date(now).getFullYear() ? ' ' + d.getFullYear() : '';
  return [days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : days > 1 && days < 7 ? name : `${name} ${d.getDate()} ${MONTH[d.getMonth()]}${year}`, at];
}
const atText = ms => { const [day, at] = dayTime(ms); return `${/^(Today|Tomorrow|Yesterday)$/.test(day) ? day.toLowerCase() : day} at ${at}`; };

/* ---- the server ---- */
// The server keeps the whole list and takes it back whole. So every change is made to the list as the server has it
// now, to the task with that id: the row or the editor it comes from may have been drawn from a list that was loaded
// again since (Run now does that), and another device may have added, changed or deleted a task meanwhile. The changes
// made here go one at a time: on a slow network a change can still be on its way when the next one is made, and the
// next one, made to the list without it, would undo it. So it waits, and then reads the list that change left.
// change(list) changes that list in place, and gives false when there is nothing to send because the task it is about
// is gone. Gives whether the list was sent. A list the server did not take leaves the one here as it was; a server that
// has not answered within 20 seconds of the click (a phone on a bad network), the wait included, counts as one that did
// not take it, and the request is stopped, so that it cannot come in after a newer list.
const WAIT = 20000;
let queue = Promise.resolve();
function changeTasks(change) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), WAIT);
  const mine = queue.then(() => sendChange(change, stop.signal)).finally(() => clearTimeout(timer));
  queue = mine.catch(() => {});
  return mine;
}
async function sendChange(change, signal) {
  const list = (await SYNC.api('GET', '/tasks', undefined, signal)).tasks || [];
  if (change(list) === false) return false;
  taskList = heard((await SYNC.api('PUT', '/tasks', { tasks: list }, signal)).tasks || []);
  return true;
}
// The same for one task: change(task) changes it in place. Gives false when the task is gone.
const changeTask = (id, change) => changeTasks(list => { const x = list.find(y => y.id === id); if (!x) return false; change(x); });
// Tasks that come back from a backup (features/backup.js; core/backup-file.js planTasks made them, switched off): each
// whose id the server's list does not have is added to it, for as long as the server keeps more (30, api/lib/tasks.js),
// through the same queue as every change made here, so that it neither undoes one on its way nor is undone by it. The
// list is the one the server has at that moment, not the one seen when the summary was drawn. Gives how many were
// added; it throws as changeTasks does when the server did not take the list.
const TASKS_MAX = 30;
export async function addTasks(list) {
  let n = 0;
  const sent = await changeTasks(now => {
    n = 0;
    for (const t of list) {
      if (now.length >= TASKS_MAX) break;
      if (!now.some(x => x.id === t.id)) { now.push({ ...t }); n++; }
    }
    if (!n) return false;
  });
  return sent ? n : 0;
}
const GONE = 'This task was deleted in the meantime, so the change was not saved.';
// The server keeps the floor of sync for the list of tasks too (api/lib/tasks.js): when its disk is down to its last
// room it refuses the list with 507. Trying again does not help then; whoever runs the server can, as the words of
// core/server.js serverWords say, the same as for a shared link.
const notSaved = (e, words) => (e && e.status === 507 ? serverWords(e) : words);
// Runs that were started here and have not ended: their Run now says Running… also when the list is drawn anew, as it
// does for a run the server says is going on. It takes no click then, and says so with aria-disabled, which leaves the
// focus on it: a disabled button would drop the focus to the page for as long as the run takes. Like Options for
// <task>, it names its task, so that a screen reader and voice control can tell the rows apart.
const running = new Set();
const isRunning = t => running.has(t.id) || t.lastResult === 'running';
// The server's mark of a run that is going on (running, api/lib/tasks.js): a run of the round, its retry or a run again
// after a restart. A press of Run now meanwhile is answered "started", and waits for that run to say how it went.
const serverRuns = t => !!t.running && typeof t.running === 'object';
const goingOn = t => t.lastResult === 'running' || serverRuns(t);
const markRunning = (b, t) => { b.setAttribute('aria-disabled', 'true'); b.textContent = 'Running…'; b.setAttribute('aria-label', `Running… ${t.title}`); };

/* ---- the list ---- */
const optsId = id => 'taskOpts-' + id;
const runId = id => 'taskRun-' + id;
const LOCKED = 'Scheduled tasks run on the server, where what they do is readable. Turn encryption off in Settings › Security to use them.';
// The server does a task without your local model, so the privacy mask does not cover what a task should do, nor what
// the server sends along with it: the name of the task, your own instructions and what Sleutel remembers about you.
const UNMASKED = 'The privacy mask does not cover scheduled tasks: the server does them without your local model, so the name of a task, what it should do, your own instructions and what Sleutel remembers about you go to its AI service as they are.';
// After a change the list is drawn anew, and once more when an editor that was open closes, and the control that was
// used goes with it. For a moment after the change, the control that takes its place gets the focus whenever the
// focus is lost (one that shows: a search can hide rows); a list that could not be had gives it to its Try again.
let want = null;
const keepFocus = id => { want = { id, until: Date.now() + 3000 }; };
const lost = () => !document.activeElement || document.activeElement === document.body;
const shows = n => !!n && n.getClientRects().length > 0;
function placeFocus() {
  if (!want) return;
  if (Date.now() > want.until) { want = null; return; }
  const n = lost() && [want.id, 'taskNew', 'taskAgain', 'taskSecurity'].map(id => $(id)).find(shows);
  if (n) n.focus();
}
// Where the focus goes once a task is gone: the Options of the task under it in the list as it shows, else of the one
// above it, else New task.
function nextTo(id) {
  const rows = [...document.querySelectorAll('#setTasks .pn-row')].filter(shows), i = rows.findIndex(r => r.dataset.key === id);
  const n = i < 0 ? null : rows[i + 1] || rows[i - 1];
  return n ? optsId(n.dataset.key) : 'taskNew';
}
const again = id => { keepFocus(id); return refreshPart(tasksSettings.box); };

export function openTasks() { return openSettingsAt(tasksSettings.box); }
export const tasksCommand = { name: 'tasks', note: 'scheduled tasks', run: () => openTasks() };
// The mark on Scheduled tasks in the rail, while the last run of a task failed: its words, '' for none. Without the
// server, or with encryption on (the server runs nothing then), there is none and nothing is asked. The list loaded in
// the last minute will do; otherwise the server is asked once, and whoever asks meanwhile waits for that answer.
let asking = null;
async function tasksMark() {
  if (!SYNC.on() || S.lock) return '';
  if (Date.now() - lastList.at > 60000) {
    asking = asking || SYNC.api('GET', '/tasks').then(r => heard(r.tasks || [])).finally(() => { asking = null; });
    await asking;
  }
  const n = failedFor(lastList.tasks);
  return !n ? '' : n === 1 ? 'the last run of a task failed' : `the last runs of ${n} tasks failed`;
}
// What this feature has in Settings (Scheduled tasks): a box that is filled by fillTasks every time its page is shown,
// and the mark on the page's button.
export const tasksSettings = { box: 'setTasks', fill: fillTasks, mark: tasksMark };

// Fills the box with what the server has. The list that is there stays while the server is asked, so that the page
// does not jump; of two fills at once (the settings of another device came in), the last one draws. A list that could
// not be had says why, in the words of the rest of the page (core/server.js serverWords; a sign-in that ran out is
// renewed in another tab, as Settings can be open over a private chat).
let fills = 0, failedWhy = null;
export async function fillTasks(box) {
  const n = ++fills;
  if (!SYNC.on()) { draw(box, 'off'); return; }
  if (!box.querySelector('.set-list-wrap')) { box.textContent = ''; box.appendChild(setStatus(el('p'), 'busy', 'Loading')); }
  let list;
  try { list = (await SYNC.api('GET', '/tasks')).tasks || []; } catch (e) { if (n === fills) { failedWhy = e; draw(box, 'failed'); } return; }
  if (n !== fills) return;
  taskList = heard(list);
  draw(box, S.lock ? 'locked' : 'on');
}
// state: 'off' (no server), 'failed' (it did not answer), 'locked' (encryption is on) or 'on'.
function draw(box, state) {
  // What was typed in the search of a long list stays when the list is drawn anew (after Pause, a save or a run), and
  // so does the focus in it.
  const old = box.querySelector('.list-search input'), query = old ? old.value : '', typing = !!old && old === document.activeElement;
  const caret = typing ? [old.selectionStart, old.selectionEnd] : null;
  box.textContent = '';
  const listed = state === 'on' || (state === 'locked' && taskList.length > 0);
  sectionHead(box, { count: listed && taskList.length ? taskList.length : null });
  // '+ New task' is made once, so that it keeps the focus while the list is drawn anew (a sync, a run that ended); it
  // goes while the server takes no new task.
  if (state !== 'on') sectionHead(box, { action: null });
  else if (!$('taskNew')) sectionHead(box, { action: { label: '+ New task', id: 'taskNew', run: () => editTask(null) } });
  const line = (kind, text, action) => box.appendChild(setStatus(el('p', 'task-note'), kind, text, action));
  if (state === 'off') line(null, 'Scheduled tasks run on your Sleutel server. Open Sleutel through its own web address and sign in to use them.');
  if (state === 'failed') line('bad', 'The scheduled tasks could not be loaded. ' + serverWords(failedWhy, { elsewhere: true }), { label: 'Try again', id: 'taskAgain', run: () => again('taskAgain') });
  if (state === 'locked') line('warn', LOCKED, { label: 'Security', id: 'taskSecurity', run: () => openSettingsAt('lockRow') });
  if (state === 'on' && S.mask.on) line('warn', UNMASKED);
  if (listed) {
    const locked = state === 'locked', list = settingList({ id: 'setTasks', columns: ['Task', 'Next run'], rows: taskList.map(t => rowOf(t, locked)),
      empty: 'No scheduled tasks yet.', search: 'Search tasks' });
    list.querySelectorAll('.pn-row').forEach((r, i) => {
      const t = taskList[i], m = r.querySelector('.row-menu'), run = [...r.querySelectorAll('button')].find(b => b.id === runId(t.id));
      if (m) m.id = optsId(t.id);
      if (run && isRunning(t)) markRunning(run, t);
    });
    box.appendChild(list);
    const search = list.querySelector('.list-search input');
    if (search && query) { search.value = query; search.dispatchEvent(new Event('input')); }
    if (search && typing) { search.focus(); search.setSelectionRange(...caret); }
    paintMarks();      // a run that failed, or one that went well after it, changes the mark
  }
  placeFocus();
}
// A row: the name, when it runs and with what, the last run; the next run; Run now and Options for <name>. With
// encryption on the server runs nothing, and changing a task would write readable text again: Open chat, Pause and
// Delete stay.
// (Its lines and its column are elements, not loose text: the search of the list reads their text.)
function rowOf(t, locked) {
  const detail = el('span'), add = (text, cls) => { const s = el('span', cls); s.textContent = text; detail.appendChild(s); };
  add([upper(whenText(t)), modelName(t.provider, t.model), searches(t) ? 'web search' : ''].filter(Boolean).join(' · '));
  const last = lastRun(t);
  if (last) add(last, /^Last run failed/.test(last) ? 'task-bad' : '');
  const col = el('span'), name = el('span', 'task-col-name'); name.textContent = 'Next run: '; col.append(name, nextRun(t, locked));
  return { key: t.id, name: t.title, detail, col,
    actions: locked ? [] : [{ label: 'Run now', ariaLabel: `Run now ${t.title}`, id: runId(t.id), run: b => runNow(t, b) }],
    menu: [
      { label: 'Open chat', run: () => openTaskChat(t) },
      ...(runsOf(t).length ? [{ label: 'Run history', dialog: true, run: () => showRuns(t) }] : []),
      { label: t.enabled ? 'Pause' : 'Resume', run: () => pauseTask(t) },
      ...(locked ? [] : [{ label: 'Edit', dialog: true, run: () => editTask(t) }]),
      { label: 'Delete', danger: true, dialog: true, run: () => deleteTask(t) },
    ] };
}
// A task searches the web when it is meant to and its service can: DeepSeek cannot, whatever the task says.
const searches = t => t.web !== false && toolsOk(t.provider);
// Options › Run history: the runs the server kept, the newest first. Never what was asked or answered: that is in the
// chat of the task.
function showRuns(t) {
  openPanel(`Runs of “${t.title}”`, body => {
    const note = el('p', 'pn-note'), ol = el('ol', 'task-runs');
    note.textContent = 'The last ten runs, the newest first. What was asked and answered is in the chat of the task.';
    runsOf(t).forEach(r => { const li = el('li', r.error ? 'task-bad' : ''); li.textContent = runLine(r, upper(atText(r.at))); ol.appendChild(li); });
    body.append(note, ol);
  });
}
function nextRun(t, locked) {
  if (!t.enabled) return t.repeat === 'once' && t.lastRun ? 'Done' : 'Paused';
  if (locked) return 'On hold';
  return t.nextRun ? dayTime(t.nextRun).join(' ') : 'Not planned yet';
}
// A reason as a sentence, with a full stop at its end, for the words that come after it.
const ended = why => (/[.!?…]$/.test(why) ? why : why + '.');
function lastRun(t) {
  const r = String(t.lastResult || ''), when = t.lastRun ? ', ' + atText(t.lastRun) : '';
  if (isRunning(t)) return 'Running now…';
  if (r === 'ok') return `Last run: done${when}`;
  // A failure that passes (a busy service) is asked once more by the server; the row says when, and while it is asked.
  if (r.startsWith('error: ') && serverRuns(t) && t.running.tries === 2) return `Last run failed${when}: ${ended(r.slice(7))} Tries again now…`;
  if (r.startsWith('error: ') && Number.isFinite(t.retryAt)) return `Last run failed${when}: ${ended(r.slice(7))} Tries again ${atText(t.retryAt)}.`;
  if (r.startsWith('error: ')) return `Last run failed${when}: ${r.slice(7)}`;
  if (r.startsWith('paused: ')) return 'Last run skipped, because encryption was on';
  return r ? `Last run${when}: ${r}` : '';
}

// Open chat: the chat of the task, once a run made it. A task that ran and whose chat is not here (deleted here or on
// another device) says so, and where it can be had back; its next run starts it again (api/lib/tasks.js adds to the
// chat of its id). A run shows in the task as its last result or its history; not as the id of its chat, which the
// editor gives every task it saves, before any run (onSave).
const hasRun = t => runsOf(t).length > 0 || /^(ok$|error: )/.test(String(t.lastResult || ''));
const openTaskChat = t => {
  const c = app.chats.find(x => x.id === t.chatId);
  if (!c) { toast(hasRun(t) ? 'The chat of this task was deleted. Its next run starts it again; until then you can restore it from Settings › Data controls › Deleted chats.' : 'The chat appears after the first run.'); return; }
  openChat(c.id); closeTo($('settings'), $('input'));            // the focus goes to its message box
};
// Pause and Resume do what the row said, whatever another device did with the task since the row was drawn.
async function pauseTask(t) {
  const on = !t.enabled, next = nextTo(t.id);
  let sent = true;
  try { sent = await changeTask(t.id, x => { x.enabled = on; }); toast(!sent ? GONE : on ? 'Task resumed' : 'Task paused'); }
  catch (e) { toast(notSaved(e, 'The task could not be changed. Try again.')); }
  again(sent ? optsId(t.id) : next);
}
// Asks first. Then the list without it goes to the server; a list the server does not take leaves the one here as it
// was (the task stays) and says so. A task that is no longer there is deleted already. Gives 'cancelled', 'deleted'
// or 'failed'.
async function deleteTask(t) {
  if (!(await confirmDialog('Delete this task?', `“${t.title}” and what it should do are removed from the server. The chat with its results stays.`, 'Delete task', { danger: true }))) return 'cancelled';
  const next = nextTo(t.id);
  try { await changeTasks(list => { const i = list.findIndex(x => x.id === t.id); if (i < 0) return false; list.splice(i, 1); }); }
  catch (e) { toast(notSaved(e, 'The task could not be deleted. Try again.')); again(optsId(t.id)); return 'failed'; }
  toast('Task deleted'); again(next);
  return 'deleted';
}
// Why Run now did not start a run, when the server did not say it started: a task another device deleted (404), a
// press the page cannot tell reached the server (no answer: the connection, or a page of nginx or Cloudflare of 500 or
// more in the place of the server's, which may come after the server started it), a sign-in to this site that ran out
// (renewed in another tab: Settings can be open over a private chat, which a reload ends), a server with no room left,
// or the server's refusal. Offline, nothing left this device.
const GONE_TASK = 'This task was deleted on another device.';
function notStarted(e) {
  const status = e && Number.isInteger(e.status) ? e.status : 0, offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (status === 404) return GONE_TASK;
  if (e && e.auth) return serverWords(e, { elsewhere: true });
  if (status === 507) return 'The task did not start: the Sleutel server has no room left. Whoever runs the server can free some space on its disk.';
  if ((!status && !(e && e.noApi)) || (e && e.page && status >= 500)) {
    if (!status && offline) return serverWords(e);
    return `${!status ? 'The Sleutel server could not be reached' : `The Sleutel server did not answer properly (error ${status})`}, so it is not known whether the task started. Its row shows the last run once the server answers.`;
  }
  return 'The task did not start. ' + serverWords(e);
}
// The server runs it in the background; its row says Running… until the run has ended, and a toast says how it went.
// Once the server said it started, a poll of the list that fails leaves it running there: the toast says so.
async function runNow(t, b) {
  if (isRunning(t)) return;
  running.add(t.id);
  if (b) markRunning(b, t);
  let started = false, told = false, next = runId(t.id);
  try {
    let r;
    try { r = await SYNC.api('POST', `/tasks/${t.id}/run`, {}); }
    catch (e) { if (e && e.status === 404) next = nextTo(t.id); throw e; }
    if (r && r.started === false) toast('The task did not run: encryption is on.');
    else {
      started = true;
      let x = null;
      for (let k = 0; k < 60; k++) {
        await new Promise(ok => setTimeout(ok, k < 5 ? 1000 : 4000));
        x = ((await SYNC.api('GET', '/tasks')).tasks || []).find(y => y.id === t.id);
        if (!x || !goingOn(x)) break;
      }
      const why = !x ? '' : String(x.lastResult).replace(/^error: /, '');
      toast(!x || goingOn(x) ? 'Still running. The result will appear in the chat of the task.'
        : x.lastResult === 'ok' ? 'Done. The result is in the chat of the task.'
        : Number.isFinite(x.retryAt) ? `The task failed: ${ended(why)} It tries again ${atText(x.retryAt)}.` : `The task failed: ${why}`);
      told = true;
      await SYNC.pull();
    }
  } catch (e) { if (!told) toast(started ? 'Still running. The result will appear in the chat of the task.' : notStarted(e)); }
  running.delete(t.id);
  again(next);
}

/* ---- the editor ---- */
// The model of a task is a value of the picker: 'service::model' (core/providers.js keyOfModel). Gives { provider,
// model }, or null for none ('').
function pickOf(v) {
  const i = String(v || '').indexOf('::');
  return i < 0 ? null : { provider: v.slice(0, i), model: v.slice(i + 2) };
}
const serviceName = p => (PROVIDERS[p] ? PROVIDERS[p].name : p);
const NO_KEY = 'Add an API key for Claude, OpenAI or DeepSeek first';
// What the picker offers: every model a chat offers (chat/models.js modelList) of each service the server can ask that
// has a key on this device, as [value, '<model> · <service>']; and what it shows first. A new task starts on the model
// of today's chat, when the server can ask that one, else on the first. A task keeps its own model also when it is none
// of those (no key here, or a model the service no longer lists, which a run would say): it comes first, and says why.
// The server never falls back to another model, which could cost more or answer otherwise.
function modelChoices(t) {
  const options = SERVER_PIDS.filter(ready).flatMap(p => modelList(p).map(m => [keyOfModel(p, m.id), `${m.name} · ${serviceName(p)}`]));
  const has = v => options.some(o => o[0] === v);
  if (t) {
    const value = keyOfModel(t.provider, t.model);
    if (!has(value)) {
      const fetched = (S.models || {})[t.provider];
      const why = !ready(t.provider) ? ' (no key saved)' : Array.isArray(fetched) && fetched.length && !fetched.some(m => m.id === t.model) ? ' (not offered any more)' : '';
      options.unshift([value, `${modelName(t.provider, t.model) || t.model} · ${serviceName(t.provider)}${why}`]);
    }
    return { options, value };
  }
  const prov = SERVER_PIDS.includes(S.provider) ? S.provider : SERVER_PIDS.find(ready);
  const today = prov ? keyOfModel(prov, prov === S.provider ? S.model : bestModel(prov)) : '';
  if (!options.length) return { options: [['', NO_KEY, true]], value: '' };
  return { options, value: has(today) ? today : options[0][0] };
}
// What the editor says the task will do: 'Runs on Mon, Wed and Fri at 07:30 with Claude Haiku 5.5, with web search.
// The result goes to the chat of this task.' A service that cannot search the web says so instead.
function summaryOf(v, custom) {
  if (v.repeat === 'days' && !v.days.length) return 'Pick the days it runs on.';
  if (!/^\d{1,2}:\d{2}$/.test(v.time)) return 'Pick the time it runs at.';
  const s = v.repeat === 'custom' ? custom : scheduleOf(v.repeat, v.days), pick = pickOf(v.model);
  const model = pick ? modelName(pick.provider, pick.model) || pick.model : '';
  const runs = `Runs ${whenText({ ...s, time: v.time })}${model ? ` with ${model}` : ''}`;
  if (pick && !toolsOk(pick.provider)) return `${runs}. ${serviceName(pick.provider)} cannot search the web. The result goes to the chat of this task.`;
  return `${runs}, ${v.web ? 'with' : 'without'} web search. The result goes to the chat of this task.`;
}
// Under the privacy mask the field of what the task should do says to which service the server sends it as written,
// and what goes along with it (api/lib/tasks.js runTask): the service of the model picked.
const unmaskedFor = pick => (S.mask.on ? `The privacy mask does not cover this: the server sends it to ${pick && PROVIDERS[pick.provider] ? PROVIDERS[pick.provider].name : 'an AI service'} as you write it, with the name of the task, your own instructions and what Sleutel remembers about you.` : '');
// t: the task as its row showed it, or nothing for a new one. A Save writes what was changed in the editor to the task
// with its id as the server has it then (changeTask); what was not changed stays as the server has it, also when
// another device changed it meanwhile, and so do a Custom schedule, the days in their order and a time written '7:30'.
function editTask(t) {
  const models = modelChoices(t);      // the server calls only Claude, OpenAI and DeepSeek itself
  const was = t ? choiceOf(t) : null, custom = was === 'custom' ? { repeat: t.repeat, days: t.days } : null;
  // A new task has its id from the first Save on: a save whose answer did not come may have been kept all the same, and
  // the next one then takes its place instead of adding the task twice.
  const id = t ? t.id : uid();
  // What the editor shows at first, as it reads its fields back (their text without spaces around it).
  const shown = t ? { title: String(t.title || '').trim(), prompt: String(t.prompt || '').trim(), model: models.value, time: timeOf(t.time), repeat: was, days: daySet(t.days), web: t.web !== false }
    : { model: models.value, time: '07:30', repeat: 'weekdays', days: [], web: true };
  openEditor({ title: t ? 'Edit task' : 'New scheduled task', saveLabel: t ? 'Save task' : 'Create task', values: { ...shown },
    // The server keeps 80 characters of a name and 20000 of what the task should do (api/lib/tasks.js): the fields take
    // no more, so nothing is cut short unseen.
    fields: [{ id: 'title', label: 'Name', placeholder: 'Morning news', attrs: { maxlength: 80 } },
      { id: 'prompt', label: 'What Sleutel should do', type: 'textarea', attrs: { maxlength: 20000 }, help: unmaskedFor(pickOf(models.value)),
        placeholder: 'Find the most important news about Cloudflare, Docker and Pterodactyl from the last 24 hours and summarize it in 5 points with links.' },
      { id: 'model', label: 'Model', type: 'select', options: models.options, help: 'Scheduled tasks can use Claude, OpenAI and DeepSeek.' },
      { id: 'time', label: 'Time', type: 'time', half: true },
      { id: 'repeat', label: 'Repeat', type: 'select', half: true, options: [...REPEAT, ...(custom ? [['custom', 'Custom: ' + repeatWords(custom)]] : [])] },
      { id: 'days', label: 'Days', type: 'days', show: v => v.repeat === 'days' },
      // A service that cannot search the web has no switch for it; what the task stored stays as it was.
      { id: 'web', label: 'Search the web first', type: 'switch', show: v => { const pick = pickOf(v.model); return !pick || toolsOk(pick.provider); } },
      { id: 'summary', type: 'note', label: v => summaryOf(v, custom) }],
    onDelete: t ? async () => { const r = await deleteTask(t); return r === 'deleted' ? true : r === 'cancelled' ? false : 'The task could not be deleted. Try again.'; } : null,
    onSave: async v => {
      if (!v.title) return ['title', 'Give the task a name.'];
      if (!v.prompt) return ['prompt', 'Write what Sleutel should do.'];
      if (!/^\d{1,2}:\d{2}$/.test(v.time)) return ['time', 'Pick a time.'];
      if (v.repeat === 'days' && !v.days.length) return ['days', 'Pick at least one day.'];
      const pick = pickOf(v.model);
      if (!t && !pick) return NO_KEY + '.';
      // What was changed here (all of it, for a new task). Repeat and its days are one schedule; Custom is only ever
      // the schedule the task had; the model is written only when another one was picked.
      const edits = {}, changed = (key, now) => !t || now !== shown[key];
      for (const key of ['title', 'prompt', 'time', 'web']) if (changed(key, v[key])) edits[key] = v[key];
      if (changed('repeat', v.repeat) || (v.repeat === 'days' && String(v.days) !== String(shown.days))) Object.assign(edits, scheduleOf(v.repeat, v.days));
      if (pick && changed('model', v.model)) Object.assign(edits, pick);
      const chat = x => { if (!x.chatId) x.chatId = ('task' + x.id).slice(0, 60); return x; };
      const next = t ? nextTo(t.id) : null;
      let sent;
      try {
        sent = await (t ? changeTask(t.id, x => chat(Object.assign(x, edits)))
          : changeTasks(list => {
            const x = chat({ id, enabled: true, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Brussels', ...edits });
            const i = list.findIndex(y => y.id === id);
            if (i < 0) list.push(x); else list[i] = x;
          }));
      } catch (e) { return notSaved(e, 'The task could not be saved. Try again.'); }
      // Deleted on another device while the editor was open: it is not brought back, and the editor closes.
      if (!sent) { toast(GONE); again(next); return; }
      toast('Task saved');
      again(t ? optsId(t.id) : 'taskNew');
    } });
  // The line under what the task should do follows the model picked (the editor writes the help of a field once).
  const form = $('edForm'), picker = form && form.querySelector('#ed-model'), help = form && form.querySelector('#edf-prompt .help');
  if (picker && help) picker.addEventListener('change', () => { help.textContent = unmaskedFor(pickOf(picker.value)); });
}
