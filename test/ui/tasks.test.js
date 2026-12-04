'use strict';
// Scheduled tasks as Settings › Automation shows them: making, changing, pausing and deleting them, also while the
// list is being loaded again (after Run now) and while another device changes it.
//
// The tests build on each other in this order. "Another device" is played by requests to the API.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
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
// Opens the list of tasks and waits until it has been loaded.
async function list() {
  await ui.sl(() => window.__sl.openTasks());
  await seen('the list of tasks', () => !!document.querySelector('#setTasks .pn-foot'));
}
// Makes a task through the editor.
async function newTask(title, prompt) {
  await list();
  await ui.page.click('#setTasks button:has-text("New task")');
  await ui.page.fill('#ed-title', title); await ui.page.fill('#ed-prompt', prompt); await ui.page.fill('#ed-web', 'no');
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
