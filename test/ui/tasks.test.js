'use strict';
// Scheduled tasks as Settings › Automation shows them: making, changing, pausing and deleting them, also while the
// list is being loaded again (after Run now) and while another device changes it.
//
// The tests build on each other in this order. "Another device" is played by requests to the API.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { stack, open, done } = require('./lib');

let app, ui;
before(async () => { app = await stack(); ui = await open(app); await ui.use('anthropic', 'claude-haiku-5-5'); });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

/* ================= what the tests share ================= */

const seen = (what, fn, arg, ms = 20000) => ui.page.waitForFunction(fn, arg, { timeout: ms }).catch(() => { throw new Error(`waited ${ms / 1000} s for ${what}`); });
// A request of the same person to the API, as another device of theirs makes it.
const api = (method, route, body) => fetch(app.url + 'api' + route, { method, headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined }).then(r => r.json());
const tasks = async () => (await api('GET', '/tasks')).tasks;
const toast = re => seen(`the message ${re}`, ([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test(t.textContent); }, [re.source, re.flags]);
// Takes the message off the screen, so that waiting for the next one does not find the one before it.
const quiet = () => ui.sl(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
// Clicks, and waits for the message the click should give.
const clickFor = async (selector, re) => { await quiet(); await ui.page.click(selector); await toast(re); };
// The question the page asks before it goes ahead: title, text and the button that goes ahead.
async function question() {
  await ui.page.waitForSelector('#confirm[open]');
  return ui.page.evaluate(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent, yes: document.getElementById('cfYes').textContent }));
}
// The row of a task in the list, and one of its buttons.
const row = title => ui.page.locator('#setTasks .pn-row').filter({ has: ui.page.locator('b', { hasText: title }) });
const press = (title, button) => row(title).locator('button', { hasText: button }).click();
// The line under the name of a task in its row: its schedule, its model and whether it searches the web.
const rowLine = title => row(title).locator('.pn-main span').first().textContent();
// What the editor shows: the models it offers and the one picked, the repeat, the time, the days ticked, web search
// ('hidden' when the model cannot search) and the warning about a schedule it cannot show for certain.
const form = () => ui.page.evaluate(() => {
  const $ = id => document.getElementById(id), warn = $('edf-unsure');
  return { models: [...$('ed-model').options].map(o => o.textContent), model: $('ed-model').value, repeat: $('ed-repeat').value, time: $('ed-time').value,
    days: $('edf-days').hidden ? 'hidden' : [...$('ed-days').querySelectorAll('input:checked')].map(c => c.parentNode.textContent),
    web: $('edf-web').hidden ? 'hidden' : $('ed-web').checked, warning: warn ? warn.textContent : '' };
});
const day = name => ui.page.locator('#ed-days label', { hasText: name }).locator('input');
// The file in which the server keeps the tasks of this person, for what no editor of Sleutel writes.
const tasksFile = () => path.join(app.dataDir, 'users', crypto.createHash('sha256').update(app.email).digest('hex').slice(0, 32), 'tasks.json');
// Opens the list of tasks and waits until it has been loaded.
async function list() {
  await ui.sl(() => window.__sl.openTasks());
  await seen('the list of tasks', () => !!document.querySelector('#setTasks .pn-foot'));
}
// Makes a task through the editor.
async function newTask(title, prompt) {
  await list();
  await ui.page.click('#setTasks button:has-text("New task")');
  await ui.page.fill('#ed-title', title); await ui.page.fill('#ed-prompt', prompt); await ui.page.uncheck('#ed-web');
  await clickFor('#edSave', /^Task saved$/);
}
// Run now, and the editor opened while the task runs; gives back once the run has ended and the list behind the
// editor has been loaded again with what the run left.
async function editDuringRun(title) {
  await quiet(); await press(title, 'Run now'); await press(title, 'Edit');
  await ui.page.waitForSelector('#editor[open]');
  await toast(/^Done\. The result is in the chat of the task\.$/);
  await seen('the list to be loaded again after the run', t => [...document.querySelectorAll('#setTasks .pn-row')].some(r => r.querySelector('b').textContent === t && r.textContent.includes('last: done')), title);
}

/* ================= changing a task ================= */

test('a task changed in the editor while Run now loaded the list again keeps the change', async () => {
  await newTask('Morning news', 'say: the first prompt');
  assert.deepEqual((await tasks()).map(t => [t.title, t.prompt]), [['Morning news', 'say: the first prompt']]);
  await editDuringRun('Morning news');
  await ui.page.fill('#ed-prompt', 'say: the changed prompt');
  await clickFor('#edSave', /^Task saved$/);
  assert.deepEqual((await tasks()).map(t => [t.title, t.prompt]), [['Morning news', 'say: the changed prompt']]);
  await seen('the editor to close', () => !document.getElementById('editor').open);
});

test('a change saved here keeps the task another device added in the meantime', async () => {
  await list();
  await press('Morning news', 'Edit'); await ui.page.waitForSelector('#editor[open]');
  const theirs = { id: 'task-evening', title: 'Evening digest', prompt: 'say: the evening', time: '19:00', repeat: 'daily', tz: 'Europe/Brussels', provider: 'anthropic', model: 'claude-haiku-5-5', web: false, enabled: true };
  await api('PUT', '/tasks', { tasks: [...await tasks(), theirs] });
  await ui.page.fill('#ed-time', '06:45');
  await clickFor('#edSave', /^Task saved$/);
  assert.deepEqual((await tasks()).map(t => [t.title, t.time]), [['Morning news', '06:45'], ['Evening digest', '19:00']]);
});

test('a change to a task that another device deleted in the meantime does not bring it back, and says so', async () => {
  await list();
  await press('Evening digest', 'Edit'); await ui.page.waitForSelector('#editor[open]');
  await api('PUT', '/tasks', { tasks: (await tasks()).filter(t => t.id !== 'task-evening') });
  await ui.page.fill('#ed-prompt', 'say: a later evening');
  await clickFor('#edSave', /^This task was deleted in the meantime, so the change was not saved\.$/);
  assert.deepEqual((await tasks()).map(t => t.title), ['Morning news']);
  await seen('the list without the deleted task', () => document.querySelectorAll('#setTasks .pn-row').length === 1);
});

/* ================= pausing and deleting ================= */

test('Pause and Resume change that task only: a task another device added in the meantime stays', async () => {
  await list();
  const theirs = { id: 'task-noon', title: 'Noon check', prompt: 'say: noon', time: '12:00', repeat: 'weekdays', tz: 'Europe/Brussels', provider: 'anthropic', model: 'claude-haiku-5-5', web: false, enabled: true };
  await api('PUT', '/tasks', { tasks: [...await tasks(), theirs] });
  await press('Morning news', 'Pause');
  await seen('the task to show as paused', () => [...document.querySelectorAll('#setTasks .pn-row b')].some(b => b.textContent === 'Morning news (paused)'));
  assert.deepEqual((await tasks()).map(t => [t.title, t.enabled]), [['Morning news', false], ['Noon check', true]]);
  await press('Morning news (paused)', 'Resume');
  await seen('the task to show as active again', () => [...document.querySelectorAll('#setTasks .pn-row b')].some(b => b.textContent === 'Morning news'));
  assert.deepEqual((await tasks()).map(t => [t.title, t.enabled]), [['Morning news', true], ['Noon check', true]]);
  await api('PUT', '/tasks', { tasks: (await tasks()).filter(t => t.id !== 'task-noon') });
});

test('Delete in the editor asks first, and deletes the task also when Run now loaded the list again in the meantime', async () => {
  await list();
  await editDuringRun('Morning news');
  await ui.page.click('#edDelete');
  assert.deepEqual(await question(), { title: 'Delete this task?', text: '“Morning news” and what it should do are removed from the server. The chat with its results stays.', yes: 'Delete task' });
  await ui.page.click('#cfNo');
  assert.deepEqual((await tasks()).map(t => t.title), ['Morning news']);      // No keeps it
  await editDuringRun('Morning news');
  await ui.page.click('#edDelete'); await question(); await clickFor('#cfYes', /^Task deleted$/);
  assert.deepEqual(await tasks(), []);
  await seen('the empty list', () => !document.querySelector('#setTasks .pn-row') && document.getElementById('setTasks').textContent.includes('No tasks yet.'));
});

/* ================= the editor ================= */

test('the editor picks a model from the services and models of a chat, the days with checkboxes, the time with a clock, and web search with a checkbox', async () => {
  await ui.sl(async () => { const sl = window.__sl; sl.S.keys.deepseek = 'sk-test-deepseek'; sl.saveSettings(); await sl.refreshModels(); });      // a second service with a key
  await list();
  await ui.page.click('#setTasks button:has-text("New task")'); await ui.page.waitForSelector('#editor[open]');
  assert.deepEqual(await form(), { models: ['Anthropic · Claude Haiku 5.5', 'Anthropic · Claude Sonnet 5', 'DeepSeek · deepseek-flash', 'DeepSeek · deepseek-v4-pro'], model: 'anthropic::claude-haiku-5-5',
    repeat: 'days', time: '07:30', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], web: true, warning: '' });      // the model of the chat, on weekdays at 07:30, as before
  await ui.page.selectOption('#ed-model', 'deepseek::deepseek-flash');
  assert.equal((await form()).web, 'hidden');                                       // DeepSeek cannot search the web
  assert.equal(await ui.page.isVisible('#edf-hourly'), false);
  await ui.page.selectOption('#ed-repeat', 'hourly');
  assert.equal((await form()).days, 'hidden');                                      // every hour: no days, and the time gives the minutes
  assert.equal(await ui.page.textContent('#edf-hourly'), 'Every hour at the minutes of this time: 08:20 runs at twenty past every hour.'); assert.equal(await ui.page.isVisible('#edf-hourly'), true);
  await ui.page.selectOption('#ed-repeat', 'days'); await ui.page.selectOption('#ed-model', 'anthropic::claude-sonnet-5');
  await ui.page.fill('#ed-title', 'Market watch'); await ui.page.fill('#ed-prompt', 'say: the markets'); await ui.page.uncheck('#ed-web');
  for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']) await day(d).uncheck();
  await ui.page.click('#edSave');
  await seen('the editor to ask for a day', () => document.querySelector('#edBody .key-status.bad').textContent === 'Tick at least one day.');
  for (const d of ['Mon', 'Wed', 'Fri', 'Sat']) await day(d).check();
  await ui.page.fill('#ed-time', '06:15');
  await clickFor('#edSave', /^Task saved$/);
  const [t] = await tasks();
  assert.deepEqual([t.title, t.provider, t.model, t.web, t.repeat, t.days, t.time], ['Market watch', 'anthropic', 'claude-sonnet-5', false, 'weekly', [1, 3, 5, 6], '06:15']);
  await seen('the row of the task', () => !!document.querySelector('#setTasks .pn-row'));
  assert.equal(await rowLine('Market watch'), 'on Mon, Wed, Fri, Sat at 06:15 · Claude Sonnet 5');
  await press('Market watch', 'Edit'); await ui.page.waitForSelector('#editor[open]');
  const again = await form();
  assert.deepEqual([again.model, again.repeat, again.time, again.days, again.web], ['anthropic::claude-sonnet-5', 'days', '06:15', ['Mon', 'Wed', 'Fri', 'Sat'], false]);
  await ui.page.check('#ed-web'); await clickFor('#edSave', /^Task saved$/);
  assert.equal((await tasks())[0].web, true);
  await seen('the row to say that the task searches the web', () => [...document.querySelectorAll('#setTasks .pn-main span')].some(s => s.textContent === 'on Mon, Wed, Fri, Sat at 06:15 · Claude Sonnet 5 · web search'));
});

test('a schedule from before the editor had days and a time is shown converted where that is certain, and as it was written with a warning where it is not', async () => {
  const old = (id, title, more) => ({ id, title, prompt: 'say: ' + title, time: '08:00', repeat: 'daily', days: [], tz: 'Europe/Brussels', provider: 'anthropic', model: 'claude-haiku-5-5', web: false, enabled: true, ...more });
  await api('PUT', '/tasks', { tasks: [...await tasks(), old('task-mwf', 'Gym days', { repeat: 'weekly', days: [5, 1, 3] }), old('task-hour', 'Hourly check', { repeat: 'hourly', time: '8:20' })] });
  // One that no editor of Sleutel wrote: by hand, in the file of the server.
  const kept = JSON.parse(fs.readFileSync(tasksFile(), 'utf8')), firstMonday = Date.UTC(2027, 0, 4, 7, 0);
  kept.tasks.push(old('task-month', 'Monthly report', { repeat: 'monthly', nextRun: firstMonday })); fs.writeFileSync(tasksFile(), JSON.stringify(kept));
  await list();
  assert.deepEqual([await rowLine('Gym days'), await rowLine('Hourly check'), await rowLine('Monthly report')],
    ['on Mon, Wed, Fri at 08:00 · Claude Haiku 5.5', 'every hour at :20 · Claude Haiku 5.5', '“monthly” at 08:00 · Claude Haiku 5.5']);
  const opened = async title => { await press(title, 'Edit'); await ui.page.waitForSelector('#editor[open]'); const f = await form(); return [f.repeat, f.time, f.days, f.warning]; };
  assert.deepEqual(await opened('Gym days'), ['days', '08:00', ['Mon', 'Wed', 'Fri'], '']); await ui.page.click('#edCancel');
  assert.deepEqual(await opened('Hourly check'), ['hourly', '08:20', 'hidden', '']); await ui.page.click('#edCancel');
  assert.deepEqual(await opened('Monthly report'), ['days', '08:00', [],
    'This task was saved to run “monthly” at 08:00, which this editor cannot show for certain. Its days stay as they are until you tick some or pick another repeat.']);
  await ui.page.fill('#ed-prompt', 'say: the month in figures');
  await clickFor('#edSave', /^Task saved$/);                                         // no day ticked: no need to, the schedule stays
  const month = (await tasks()).find(t => t.id === 'task-month');
  assert.deepEqual([month.prompt, month.repeat, month.days, month.time, month.nextRun], ['say: the month in figures', 'monthly', [], '08:00', firstMonday]);      // not every Monday
  assert.equal(await rowLine('Monthly report'), '“monthly” at 08:00 · Claude Haiku 5.5');
});

test('editing a task keeps its id, its chat, how its last run went and its next run', async () => {
  await list();
  await quiet(); await press('Gym days', 'Run now'); await toast(/^Done\. The result is in the chat of the task\.$/);
  const before = (await tasks()).find(t => t.id === 'task-mwf');
  assert.deepEqual([before.lastResult, typeof before.lastRun, before.chatId, typeof before.nextRun], ['ok', 'number', 'tasktask-mwf', 'number']);
  await list();
  await press('Gym days', 'Edit'); await ui.page.waitForSelector('#editor[open]');
  await ui.page.fill('#ed-prompt', 'say: the gym, changed');
  await clickFor('#edSave', /^Task saved$/);
  const all = await tasks();
  assert.deepEqual(all.find(t => t.id === 'task-mwf'), { ...before, prompt: 'say: the gym, changed', days: [1, 3, 5] });      // the days in order: the same days
  assert.deepEqual(all.map(t => t.id).sort(), ['task-hour', 'task-month', 'task-mwf', all.find(t => t.title === 'Market watch').id].sort());
});
