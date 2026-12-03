'use strict';
// Scheduled tasks: a question the user wants asked at set times. The server asks it (no browser has to be open)
// and adds question and answer to a chat of the user. Here: the list of tasks per user, running one task, the
// scheduler's round over all users, and the routes /tasks. Not here: the time maths (schedule.js), how a model
// service is asked (models.js), and the timer that starts a round (server.js).
const path = require('path');
const { ID } = require('./ids');
const { nextRun } = require('./schedule');

// userDirs(): the folders of all users. accountAt(dir): the chats in a folder and their index.
// settingsOf(dir): what the user saved in the app. nextRev(): the next revision number.
// ask(keys, service, model, system, prompt, web): asks a model service. services: the names of the services a task may use.
module.exports = function createTasks({ files, userDirs, accountAt, settingsOf, nextRev, ask, services, now, log }) {
  const runningTasks = new Set();
  async function runTask(dir, task) {
    const tag = dir + ':' + task.id; if (runningTasks.has(tag)) return { busy: true };
    runningTasks.add(tag);
    let result;
    try {
      const set = settingsOf(dir);
      if (set.lock) throw new Error('Encryption is on, so the server cannot use your API key.');
      const facts = set.memory && set.memory.on && Array.isArray(set.memory.items) && set.memory.items.length ? `# What you remember about the user\n${set.memory.items.map(x => '- ' + x.text).join('\n')}` : '';
      const when = new Date(now()).toLocaleString('en-GB', { timeZone: task.tz || 'Europe/Brussels', dateStyle: 'full', timeStyle: 'short' });
      const system = [String(set.system || '').trim(), facts, `This is a scheduled task ("${task.title}") that runs automatically at ${when}. Nobody is waiting in the chat to answer questions: do the work completely and write the result for the user to read later.`].filter(Boolean).join('\n\n');
      result = await ask(set.keys || {}, task.provider, task.model, system, task.prompt, task.web !== false);
    } catch (e) { result = { error: String(e.message || e).slice(0, 400) }; }
    finally { runningTasks.delete(tag); }
    // add to the chat of this task (the index is read only now: the user may have changed chats while the model was busy)
    const at = now(), chatId = task.chatId && ID.test(task.chatId) ? task.chatId : ('task' + task.id).slice(0, 60);
    const a = accountAt(dir), file = a.chatFile(chatId), old = files.readJson(file, null);
    const chat = old && old.data && !old.data.enc ? old.data : { id: chatId, title: task.title, pinned: false, createdAt: at, messages: [], taskId: task.id };
    if (old && old.data && old.data.enc) return { error: 'The chat is encrypted.' };
    chat.messages.push({ role: 'user', content: [{ type: 'text', text: task.prompt }], task: task.id, at });
    chat.messages.push({ role: 'assistant', content: [{ type: 'text', text: result.text || '' }], provider: task.provider, model: task.model, task: task.id, at, ...(result.usage ? { usage: result.usage } : {}), ...(result.sources && result.sources.length ? { sources: result.sources } : {}), ...(result.error ? { error: `The scheduled task could not run: ${result.error}` } : {}) });
    if (chat.messages.length > 400) chat.messages.splice(0, chat.messages.length - 400);
    chat.updatedAt = at; chat.unread = true;
    const rev = nextRev(); files.writeJson(file, { rev, data: chat });
    a.idx.chats[chatId] = rev; delete a.idx.deleted[chatId]; a.saveIdx();
    return { chatId, ok: !result.error, error: result.error };
  }
  function tasksOf(dir) { return files.readJson(path.join(dir, 'tasks.json'), { tasks: [] }).tasks || []; }
  function saveTasks(dir, tasks) { files.writeJson(path.join(dir, 'tasks.json'), { tasks }); }
  // One round of the scheduler: starts every task of every user that is due.
  async function tick() {
    const dirs = userDirs(), time = now();
    for (const dir of dirs) {
      const tasks = tasksOf(dir); let changed = false;
      for (const t of tasks) {
        if (!t.enabled) continue;
        if (!t.nextRun) { t.nextRun = nextRun(t, time); changed = true; continue; }
        if (t.nextRun > time) continue;
        t.lastRun = time; t.nextRun = t.repeat === 'once' ? null : nextRun(t, time + 1000); if (t.repeat === 'once') t.enabled = false; changed = true;
        saveTasks(dir, tasks); changed = false;
        runTask(dir, t).then(r => { const l = tasksOf(dir), x = l.find(y => y.id === t.id); if (x) { x.lastResult = r.error ? 'error: ' + r.error : 'ok'; x.chatId = x.chatId || r.chatId; saveTasks(dir, l); } }).catch(e => log('task', e));
      }
      if (changed) saveTasks(dir, tasks);
    }
  }

  const routes = [
    ['GET', '/tasks', ({ account: a, reply }) => reply(200, { tasks: tasksOf(a.dir), now: now() })],
    ['PUT', '/tasks', async ({ account: a, body, reply }) => {
      const b = await body(), old = tasksOf(a.dir);
      const list = (Array.isArray(b.tasks) ? b.tasks : []).slice(0, 30).filter(t => t && ID.test(t.id || '')).map(t => {
        const o = old.find(x => x.id === t.id) || {};
        const x = { id: t.id, title: String(t.title || 'Taak').slice(0, 80), prompt: String(t.prompt || '').slice(0, 20000), time: /^\d{1,2}:\d{2}$/.test(t.time || '') ? t.time : '08:00',
          repeat: ['daily', 'weekdays', 'weekend', 'weekly', 'hourly', 'once'].includes(t.repeat) ? t.repeat : 'daily', days: Array.isArray(t.days) ? t.days.filter(d => d >= 1 && d <= 7).slice(0, 7) : [],
          tz: typeof t.tz === 'string' && t.tz.length < 60 ? t.tz : 'Europe/Brussels', provider: services.includes(t.provider) ? t.provider : 'anthropic', model: String(t.model || '').slice(0, 120),
          web: t.web !== false, enabled: t.enabled !== false, chatId: ID.test(t.chatId || '') ? t.chatId : o.chatId, lastRun: o.lastRun, lastResult: o.lastResult };
        try { Intl.DateTimeFormat('en', { timeZone: x.tz }); } catch { x.tz = 'Europe/Brussels'; }
        const same = o.time === x.time && o.repeat === x.repeat && String(o.days) === String(x.days) && o.tz === x.tz && o.enabled === x.enabled;
        x.nextRun = x.enabled ? (same && o.nextRun ? o.nextRun : nextRun(x, now())) : null;
        return x;
      });
      saveTasks(a.dir, list); return reply(200, { tasks: list });
    }],
    ['POST', /^\/tasks\/([A-Za-z0-9_-]{4,64})\/run$/, ({ account: a, match, reply }) => {
      const t = tasksOf(a.dir).find(x => x.id === match[1]); if (!t) return reply(404, { error: 'Not found' });
      // runs in the background: Cloudflare cuts requests after 100 s, a task with web search can take longer
      const started = now();
      { const l = tasksOf(a.dir), x = l.find(y => y.id === t.id); if (x) { x.lastResult = 'running'; saveTasks(a.dir, l); } }
      runTask(a.dir, t).then(r => { const l = tasksOf(a.dir), x = l.find(y => y.id === t.id); if (x) { x.lastRun = started; x.lastResult = r.busy ? x.lastResult : r.error ? 'error: ' + r.error : 'ok'; x.chatId = x.chatId || r.chatId; saveTasks(a.dir, l); } }).catch(e => log('task', e));
      return reply(200, { started: true });
    }],
  ];
  return { runTask, tick, routes };
};
