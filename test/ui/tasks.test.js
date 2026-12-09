'use strict';
// Settings › Scheduled tasks and the task editor. Repeat builds the schedule that the server keeps and plans with
// (api/lib/tasks.js and api/lib/schedule.js, whose own sums these tests use), and the summary says it in words; a
// schedule made before reads Custom and stays as it is; Delete asks first, in the list and in the editor; Run now, Open
// chat, Pause and Resume; the states of the list; the checks of the editor; and the focus once an editor or a panel
// closes. The page runs on an English clock of 24 hours, in Brussels.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');
const { nextRun, zoned, fromZoned } = require('../../api/lib/schedule');

const TZ = 'Europe/Brussels', CLOCK = { locale: 'en-GB', timezoneId: TZ };
let app, ui, page;
before(async () => {
  app = await stack();
  ui = await open(app, { context: CLOCK }); page = ui.page;
  await ui.use('anthropic', 'claude-haiku-5-5');
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
// A test that failed halfway leaves nothing open for the next one, and no answer of the server made up.
beforeEach(async () => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.evaluate(async () => {
    (await import('/app/ui/menu.js')).closeMenu();
    if (document.getElementById('confirm').open) document.getElementById('cfNo').click();
    for (const id of ['editor', 'panel', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); }
  });
});

/* ================= what the tests share ================= */

// A request of the same person to the API, as another device of theirs makes it.
const api = (method, route, body) => fetch(app.url + 'api' + route, { method, headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined }).then(r => r.json());
const tasks = async () => (await api('GET', '/tasks')).tasks;
// A task as the API takes it: daily at 08:00, with web search, unless more says otherwise.
const task = (id, title, more = {}) => ({ id, title, prompt: 'say: ' + title, time: '08:00', repeat: 'daily', days: [], tz: TZ, provider: 'anthropic', model: 'claude-haiku-5-5', web: true, enabled: true, ...more });
const seen = (what, fn, arg, ms = 20000) => page.waitForFunction(fn, arg, { timeout: ms }).catch(() => { throw new Error(`waited ${ms / 1000} s for ${what}`); });
const toast = re => seen(`the message ${re}`, ([s, f]) => { const t = document.getElementById('toast'); return t.classList.contains('is-on') && new RegExp(s, f).test(t.textContent); }, [re.source, re.flags]);
const focusOn = id => seen(`the focus on #${id}`, x => !!document.activeElement && document.activeElement.id === x, id, 5000);
const closed = () => page.waitForFunction(() => !document.getElementById('editor').open);
const summary = () => page.textContent('#edf-summary');
const options = () => page.$$eval('#ed-repeat option', os => os.map(o => o.textContent));
// Settings › Scheduled tasks, with these tasks on the server (when given).
async function list(now) {
  if (now) await api('PUT', '/tasks', { tasks: now });
  await page.evaluate(() => window.__sl.openTasks());
  await page.waitForSelector('#setTasks .set-list-wrap, #setTasks .task-note');
}
// The rows of the list: the name, the lines under it, the next run, and the names of its buttons.
const rows = () => page.evaluate(() => [...document.querySelectorAll('#setTasks .pn-row')].map(r => ({ name: r.querySelector('.pn-main b').textContent,
  lines: [...r.querySelectorAll('.pn-main > span span')].filter(s => !s.querySelector('span')).map(s => s.textContent), bad: [...r.querySelectorAll('.pn-main .task-bad')].map(s => s.textContent),
  next: r.querySelector('.pn-col').textContent.replace(/^Next run: /, ''), buttons: [...r.querySelectorAll('.pn-acts button')].map(b => b.getAttribute('aria-label') || b.textContent) })));
// Options for <task>: without a line, gives its lines (a red one with ! in front) and closes it; with one, picks it.
async function menu(id, line) {
  await page.click('#taskOpts-' + id); await page.waitForSelector('.menu');
  if (line) { await page.getByRole('menuitem', { name: line, exact: true }).click(); return null; }
  const lines = await page.$$eval('.menu [role^=menuitem]', bs => bs.map(b => (b.classList.contains('is-danger') ? '!' : '') + b.querySelector('span').firstChild.textContent));
  await page.keyboard.press('Escape');
  return lines;
}
// The question the page asks before it goes ahead: title, text and the button that goes ahead.
async function question() {
  await page.waitForSelector('#confirm[open]');
  return page.evaluate(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent, yes: document.getElementById('cfYes').textContent }));
}
// The server that does not take the list (a PUT of /api/tasks), or does not answer at all.
const TASKS = /\/api\/tasks$/;
const putFails = r => r.request().method() === 'PUT' ? r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' }) : r.fallback();
const allFails = r => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' });
// The runs of a task in the week from Monday 7 December 2026, midnight on its clock, as the server plans them with its
// own sums: [weekday (1 for Monday), 'HH:MM'] each.
function week(t) {
  const start = fromZoned(2026, 12, 7, 0, 0, t.tz), end = start + 7 * 864e5, runs = [], two = n => String(n).padStart(2, '0');
  for (let at = start; runs.length < 200;) {
    const n = nextRun(t, at); if (!n || n >= end) break;
    const z = zoned(n, t.tz); runs.push([z.wd, `${two(z.h)}:${two(z.mi)}`]); at = n;
  }
  return runs;
}

/* ================= the editor and the schedule ================= */

test('Repeat: each choice builds the schedule the server runs, and the summary says it in words', async () => {
  await list([]);
  const CHOICES = [
    // value, the name it has, the schedule the server keeps, the summary in words, the weekdays it runs on
    ['daily', 'Every day', { repeat: 'daily', days: [] }, 'every day at 07:30', [1, 2, 3, 4, 5, 6, 7]],
    ['weekdays', 'Weekdays', { repeat: 'weekdays', days: [] }, 'every weekday at 07:30', [1, 2, 3, 4, 5]],
    ['weekend', 'Weekend', { repeat: 'weekend', days: [] }, 'on Sat and Sun at 07:30', [6, 7]],
    ['hourly', 'Every hour', { repeat: 'hourly', days: [] }, 'every hour at :30', [1, 2, 3, 4, 5, 6, 7]],
    ['once', 'Once', { repeat: 'once', days: [] }, 'once at 07:30', [1]],
    ['days', 'On these days', { repeat: 'weekly', days: [1, 3, 5] }, 'on Mon, Wed and Fri at 07:30', [1, 3, 5]],
  ];
  for (const [value, label, kept, words, days] of CHOICES) {
    await page.click('#taskNew'); await page.waitForSelector('#editor[open]');
    if (value === 'daily') {      // the first time: what a new task starts with
      assert.deepEqual(await page.evaluate(() => ({ title: document.getElementById('edTitle').textContent, save: document.getElementById('edSave').textContent,
        size: document.getElementById('editor').className, labels: [...document.querySelectorAll('#edForm label[for], #edForm .label')].filter(l => !l.closest('[hidden]')).map(l => l.textContent),
        time: document.getElementById('ed-time').value, repeat: document.getElementById('ed-repeat').value, web: document.getElementById('ed-web').checked })),
      { title: 'New scheduled task', save: 'Create task', size: 'dlg-m', labels: ['Name', 'What Sleutel should do', 'Time', 'Repeat', 'Search the web first'], time: '07:30', repeat: 'weekdays', web: true });
      assert.deepEqual(await options(), ['Every day', 'Weekdays', 'Weekend', 'Every hour', 'Once', 'On these days']);
      assert.equal(await summary(), 'Runs every weekday at 07:30 with Claude Haiku 5.5, with web search. The result goes to the chat of this task.');
    }
    const name = 'Task ' + label.toLowerCase(), web = value !== 'hourly';
    await page.fill('#ed-title', name); await page.fill('#ed-prompt', 'say: done');
    await page.selectOption('#ed-repeat', value);
    assert.equal(await page.isVisible('#edf-days'), value === 'days', 'the days only for On these days');
    if (value === 'days') for (const d of ['Fri', 'Mon', 'Wed']) await page.click(`#ed-days label:text-is("${d}")`);
    if (!web) await page.setChecked('#ed-web', false);
    assert.equal(await summary(), `Runs ${words} with Claude Haiku 5.5, ${web ? 'with' : 'without'} web search. The result goes to the chat of this task.`);
    await page.click('#edSave'); await closed();
    const t = (await tasks()).find(x => x.title === name);
    assert.deepEqual({ repeat: t.repeat, days: t.days, time: t.time, web: t.web }, { ...kept, time: '07:30', web }, label);
    // The server plans it as the summary says.
    const runs = week(t);
    if (value === 'hourly') {
      assert.equal(runs.length, 7 * 24); assert.ok(runs.every(([, at]) => at.endsWith(':30')));
    } else {
      assert.ok(runs.every(([, at]) => at === '07:30'), label);
      assert.deepEqual((value === 'once' ? runs.slice(0, 1) : runs).map(([d]) => d), days, label);      // once: the next 07:30
    }
    // The row says it too.
    await seen(`the row of ${name}`, n => [...document.querySelectorAll('#setTasks .pn-row b')].some(b => b.textContent === n), name);
    const row = (await rows()).find(r => r.name === name);
    assert.equal(row.lines[0], `${words.charAt(0).toUpperCase() + words.slice(1)} · Claude Haiku 5.5${web ? ' · web search' : ''}`);
  }
  // A task opens with the choice that built its schedule: Every hour, without web search.
  const hourly = (await tasks()).find(x => x.title === 'Task every hour');
  await menu(hourly.id, 'Edit'); await page.waitForSelector('#editor[open]');
  assert.deepEqual(await page.evaluate(() => ({ repeat: document.getElementById('ed-repeat').value, web: document.getElementById('ed-web').checked, time: document.getElementById('ed-time').value })),
    { repeat: 'hourly', web: false, time: '07:30' });
  assert.equal(await summary(), 'Runs every hour at :30 with Claude Haiku 5.5, without web search. The result goes to the chat of this task.');
  await page.click('#edCancel'); await closed();
});

test('a schedule made before reads Custom and is kept when the task is saved', async () => {
  // Made through the API, or by an older Sleutel: every day on Tue and Thu at 7:30 (the server plans it on those two
  // days); and On these days, its days in another order.
  await list([task('task-old', 'Old digest', { time: '7:30', repeat: 'daily', days: [4, 2] }), task('task-mixed', 'Mixed days', { time: '18:00', repeat: 'weekly', days: [5, 1, 3], web: false })]);
  const before = await tasks(), was = id => before.find(x => x.id === id);
  assert.deepEqual((await rows()).map(r => r.lines[0]), ['On Tue and Thu at 07:30 · Claude Haiku 5.5 · web search', 'On Mon, Wed and Fri at 18:00 · Claude Haiku 5.5']);
  const shown = () => page.evaluate(() => { const s = document.getElementById('ed-repeat'); return { repeat: s.value, reads: s.selectedOptions[0].textContent, time: document.getElementById('ed-time').value,
    days: document.getElementById('edf-days').hidden ? null : [...document.querySelectorAll('#ed-days input:checked')].map(c => c.parentElement.textContent) }; });

  await menu('task-old', 'Edit'); await page.waitForSelector('#editor[open]');
  assert.equal(await page.textContent('#edTitle'), 'Edit task');
  assert.deepEqual(await shown(), { repeat: 'custom', reads: 'Custom: on Tue and Thu', time: '07:30', days: null });
  assert.deepEqual(await options(), ['Every day', 'Weekdays', 'Weekend', 'Every hour', 'Once', 'On these days', 'Custom: on Tue and Thu']);
  assert.equal(await summary(), 'Runs on Tue and Thu at 07:30 with Claude Haiku 5.5, with web search. The result goes to the chat of this task.');
  await page.fill('#ed-title', 'Old digest, renamed'); await page.click('#edSave'); await closed();
  let t = (await tasks()).find(x => x.id === 'task-old');
  assert.deepEqual({ title: t.title, repeat: t.repeat, days: t.days, time: t.time, nextRun: t.nextRun },
    { title: 'Old digest, renamed', repeat: 'daily', days: [4, 2], time: '7:30', nextRun: was('task-old').nextRun });      // the server kept its plan as well

  // On these days with its days in another order: the editor shows them, and a save that changes nothing keeps them so.
  await menu('task-mixed', 'Edit'); await page.waitForSelector('#editor[open]');
  assert.deepEqual(await shown(), { repeat: 'days', reads: 'On these days', time: '18:00', days: ['Mon', 'Wed', 'Fri'] });
  assert.deepEqual(await options(), ['Every day', 'Weekdays', 'Weekend', 'Every hour', 'Once', 'On these days']);
  assert.equal(await summary(), 'Runs on Mon, Wed and Fri at 18:00 with Claude Haiku 5.5, without web search. The result goes to the chat of this task.');
  await page.click('#edSave'); await closed();
  t = (await tasks()).find(x => x.id === 'task-mixed');
  assert.deepEqual({ repeat: t.repeat, days: t.days, nextRun: t.nextRun }, { repeat: 'weekly', days: [5, 1, 3], nextRun: was('task-mixed').nextRun });

  // A choice of Repeat takes the place of the Custom schedule, and then the task is that choice's.
  await menu('task-old', 'Edit'); await page.waitForSelector('#editor[open]');
  await page.selectOption('#ed-repeat', 'weekend');
  assert.equal(await summary(), 'Runs on Sat and Sun at 07:30 with Claude Haiku 5.5, with web search. The result goes to the chat of this task.');
  await page.click('#edSave'); await closed();
  t = (await tasks()).find(x => x.id === 'task-old');
  assert.deepEqual({ repeat: t.repeat, days: t.days, time: t.time }, { repeat: 'weekend', days: [], time: '7:30' });
  await menu('task-old', 'Edit'); await page.waitForSelector('#editor[open]');
  assert.deepEqual(await shown(), { repeat: 'weekend', reads: 'Weekend', time: '07:30', days: null });
  assert.deepEqual(await options(), ['Every day', 'Weekdays', 'Weekend', 'Every hour', 'Once', 'On these days']);
  await page.click('#edCancel'); await closed();
});

test('the editor checks the name, what it should do, the time and the days, and asks for an API key', async () => {
  await list([]);
  await page.click('#taskNew'); await page.waitForSelector('#editor[open]');
  const said = () => page.evaluate(() => ({ under: [...document.querySelectorAll('#edBody .ed-err')].map(p => [p.id, p.textContent]), focus: document.activeElement.id }));
  await page.click('#edSave');
  assert.deepEqual(await said(), { under: [['ed-title-err', 'Give the task a name.']], focus: 'ed-title' });
  await page.fill('#ed-title', 'Checks'); await page.click('#edSave');
  assert.deepEqual(await said(), { under: [['ed-prompt-err', 'Write what Sleutel should do.']], focus: 'ed-prompt' });
  await page.fill('#ed-prompt', 'say: checked'); await page.fill('#ed-time', '');
  assert.equal(await summary(), 'Pick the time it runs at.');
  await page.click('#edSave');
  assert.deepEqual(await said(), { under: [['ed-time-err', 'Pick a time.']], focus: 'ed-time' });
  await page.fill('#ed-time', '06:15'); await page.selectOption('#ed-repeat', 'days');
  assert.equal(await summary(), 'Pick the days it runs on.');
  await page.click('#edSave');
  assert.deepEqual((await said()).under, [['ed-days-err', 'Pick at least one day.']]);
  await page.click('#ed-days label:text-is("Tue")');
  assert.equal(await summary(), 'Runs on Tue at 06:15 with Claude Haiku 5.5, with web search. The result goes to the chat of this task.');
  await page.click('#edSave'); await closed(); await toast(/^Task saved$/);
  const t = (await tasks()).find(x => x.title === 'Checks');
  assert.deepEqual({ time: t.time, repeat: t.repeat, days: t.days, provider: t.provider, model: t.model, chatId: t.chatId, enabled: t.enabled, tz: t.tz },
    { time: '06:15', repeat: 'weekly', days: [2], provider: 'anthropic', model: 'claude-haiku-5-5', chatId: 'task' + t.id, enabled: true, tz: TZ });

  // A device whose model is no service the server calls, with no key for one and no Claude of the site: a new task
  // asks for a key first.
  const other = await open(app, { context: CLOCK });
  try {
    await other.ctx.route(/\/anthropic\/v1\/models/, r => r.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' }));
    await other.reload();
    await other.page.waitForFunction(() => window.__sl.claude.state === 'none');
    await other.sl(() => { window.__sl.S.provider = 'local'; });      // here only: not saved, so the other device keeps its model
    await other.sl(() => window.__sl.openTasks());
    await other.page.click('#taskNew'); await other.page.waitForSelector('#editor[open]');
    await other.page.fill('#ed-title', 'No key'); await other.page.fill('#ed-prompt', 'say: no key');
    assert.equal(await other.page.textContent('#edf-summary'), 'Runs every weekday at 07:30, with web search. The result goes to the chat of this task.');
    await other.page.click('#edSave');
    assert.equal(await other.page.textContent('#edBody [role=alert]'), 'Add an API key for Claude, OpenAI or DeepSeek first.');
    assert.equal(await other.page.evaluate(() => document.getElementById('editor').open), true);
    assert.ok(!(await tasks()).some(x => x.title === 'No key'));
  } finally { await other.close(); }
});

test('the editor comes in three sizes, and the width of before still works', async () => {
  const sizes = await page.evaluate(async () => {
    const { openEditor } = await import('/app/ui/editor.js'), d = document.getElementById('editor'), out = {};
    for (const [name, more] of [['none', {}], ['s', { size: 's' }], ['m', { size: 'm' }], ['l', { size: 'l' }], ['width 560', { width: 560 }], ['width 660', { width: 660 }], ['width 720', { width: 720 }]]) {
      openEditor({ title: 'A size', fields: [{ id: 'name', label: 'Name' }], onSave: () => {}, ...more });
      out[name] = `${d.className} ${Math.round(d.getBoundingClientRect().width)}`;
      d.close(); await new Promise(r => setTimeout(r, 0));
    }
    return out;
  });
  assert.deepEqual(sizes, { none: 'dlg-m 560', s: 'dlg-s 420', m: 'dlg-m 560', l: 'dlg-l 880', 'width 560': 'dlg-m 560', 'width 660': 'dlg-l 880', 'width 720': 'dlg-l 880' });
  assert.equal(await page.getAttribute('#editor', 'style'), null);      // no width of its own any more
});

/* ================= the list ================= */

test('Delete asks, in the list and in the editor', async () => {
  await list([task('task-plants', 'Water the plants'), task('task-report', 'Weekly report'), task('task-news', 'Morning news')]);
  const asks = name => ({ title: 'Delete this task?', text: `“${name}” and what it should do are removed from the server. The chat with its results stays.`, yes: 'Delete task' });
  // In the list: the last line of Options for <task>, in red. Cancel keeps the task.
  assert.deepEqual(await menu('task-plants'), ['Open chat', 'Pause', 'Edit', '!Delete']);
  await menu('task-plants', 'Delete');
  assert.deepEqual(await question(), asks('Water the plants'));
  await page.click('#cfNo');
  await focusOn('taskOpts-task-plants');
  assert.equal((await tasks()).length, 3);
  // Delete task: gone from the server and from the list, and the focus goes to the Options of the next task.
  await menu('task-plants', 'Delete'); await question(); await page.click('#cfYes');
  await toast(/^Task deleted$/);
  await seen('the row to go', () => !document.getElementById('taskOpts-task-plants'));
  assert.deepEqual((await tasks()).map(t => t.id), ['task-report', 'task-news']);
  await focusOn('taskOpts-task-report');
  // A delete the server does not take: the task stays, and a message says so.
  await page.route(TASKS, putFails);
  await menu('task-report', 'Delete'); await question(); await page.click('#cfYes');
  await toast(/^The task could not be deleted\. Try again\.$/);
  await page.unroute(TASKS, putFails);
  assert.deepEqual((await rows()).map(r => r.name), ['Weekly report', 'Morning news']);
  assert.deepEqual((await tasks()).map(t => t.id), ['task-report', 'task-news']);

  // In the editor: Delete asks the same question, and Cancel keeps the editor with what was typed.
  await menu('task-report', 'Edit'); await page.waitForSelector('#editor[open]');
  await page.fill('#ed-title', 'Weekly report, changed');
  await page.click('#edDelete');
  assert.deepEqual(await question(), asks('Weekly report'));
  await page.click('#cfNo');
  assert.deepEqual(await page.evaluate(() => ({ open: document.getElementById('editor').open, title: document.getElementById('ed-title').value })), { open: true, title: 'Weekly report, changed' });
  // Not taken by the server: the editor stays open and says so.
  await page.route(TASKS, putFails);
  await page.click('#edDelete'); await question(); await page.click('#cfYes');
  await page.waitForFunction(() => document.querySelector('#edBody [role=alert]').textContent === 'The task could not be deleted. Try again.');
  await toast(/^The task could not be deleted\. Try again\.$/);
  assert.equal(await page.evaluate(() => document.getElementById('editor').open), true);
  await page.unroute(TASKS, putFails);
  // Delete task: the editor closes, the task is gone, and the focus goes to the Options of the task that is left.
  await page.click('#edDelete'); await question(); await page.click('#cfYes');
  await closed(); await toast(/^Task deleted$/);
  assert.deepEqual((await tasks()).map(t => t.id), ['task-news']);
  await seen('the row to go', () => !document.getElementById('taskOpts-task-report'));
  await focusOn('taskOpts-task-news');
  // The last task: the list is empty, and the focus goes to New task.
  await menu('task-news', 'Delete'); await question(); await page.click('#cfYes');
  await seen('the empty list', () => /No scheduled tasks yet\./.test(document.getElementById('setTasks').textContent));
  assert.deepEqual(await tasks(), []);
  await focusOn('taskNew');
});

test('the Delete of the question is red', { todo: 'the red comes with confirmDialog of the look package (danger from the first verb, #cfYes .btn-danger-solid); added when wave 2 is merged' }, async () => {
  await list([task('task-red', 'Red check')]);
  await menu('task-red', 'Delete'); await question();
  const red = await page.$eval('#cfYes', b => b.classList.contains('btn-danger-solid') && !b.classList.contains('btn-primary'));
  await page.click('#cfNo');
  assert.ok(red, 'Delete task is red');
});

test('Run now says Running… and then how it went; Open chat, Pause and Resume', async () => {
  await list([task('task-quick', 'Quick check', { prompt: 'say: All is well.', web: false }), task('task-broken', 'Broken check', { prompt: 'fail: 500 The model is out for a moment.', web: false })]);
  let r = await rows();
  assert.deepEqual(r.map(x => [x.name, x.lines, x.buttons]), [['Quick check', ['Every day at 08:00 · Claude Haiku 5.5'], ['Run now', 'Options for Quick check']],
    ['Broken check', ['Every day at 08:00 · Claude Haiku 5.5'], ['Run now', 'Options for Broken check']]]);
  assert.ok(r.every(x => /^(Today|Tomorrow) 08:00$/.test(x.next)), r.map(x => x.next).join(', '));
  // Before its first run, Open chat says where the result will be, and Settings stays.
  await menu('task-quick', 'Open chat'); await toast(/^The chat appears after the first run\.$/);
  assert.equal(await page.evaluate(() => document.getElementById('settings').open), true);

  await page.click('#taskRun-task-quick');
  await seen('Running…', () => { const b = document.getElementById('taskRun-task-quick'); return !!b && b.disabled && b.textContent === 'Running…'; }, null, 5000);
  await toast(/^Done\. The result is in the chat of the task\.$/);
  await seen('Run now again', () => { const b = document.getElementById('taskRun-task-quick'); return !!b && !b.disabled && b.textContent === 'Run now'; });
  r = await rows();
  assert.match(r[0].lines[1], /^Last run: done, today at \d\d:\d\d$/); assert.deepEqual(r[0].bad, []);
  // A run that fails: the toast says why, and the line of the last run is red.
  await page.click('#taskRun-task-broken');
  await toast(/^The task failed: .*The model is out for a moment\./);
  await seen('the failed run in the list', () => !!document.querySelector('#setTasks .pn-row .task-bad'));
  r = await rows();
  assert.match(r[1].bad[0] || '', /^Last run failed, today at \d\d:\d\d: .*The model is out for a moment\./);

  // Open chat: Settings closes, and the chat of the task shows its result.
  await menu('task-quick', 'Open chat');
  await page.waitForFunction(() => !document.getElementById('settings').open);
  await seen('the chat of the task', () => [...document.querySelectorAll('.msg-assistant')].some(m => /All is well\./.test(m.textContent)));

  // Pause and Resume, in Options.
  await list();
  await menu('task-quick', 'Pause'); await toast(/^Task paused$/);
  assert.equal((await tasks()).find(t => t.id === 'task-quick').enabled, false);
  await seen('Paused', () => /Paused$/.test(document.querySelector('#setTasks .pn-row .pn-col').textContent));
  assert.deepEqual(await menu('task-quick'), ['Open chat', 'Resume', 'Edit', '!Delete']);
  await menu('task-quick', 'Resume'); await toast(/^Task resumed$/);
  assert.equal((await tasks()).find(t => t.id === 'task-quick').enabled, true);
  await seen('the next run again', () => /(Today|Tomorrow) 08:00$/.test(document.querySelector('#setTasks .pn-row .pn-col').textContent));
  await focusOn('taskOpts-task-quick');
});

test('the states: no tasks yet, a server that does not answer, and no server', async () => {
  await list([]);
  await seen('the empty list', () => /No scheduled tasks yet\./.test(document.getElementById('setTasks').textContent));
  assert.equal(await page.textContent('#taskNew'), 'New task');
  // A server that does not answer: the list says so, without New task, and Try again asks it again.
  await page.route(TASKS, allFails);
  await page.evaluate(() => window.__sl.refreshPart('setTasks'));
  await seen('the message', () => /The server could not be reached\./.test(document.getElementById('setTasks').textContent));
  assert.deepEqual(await page.evaluate(() => ({ again: document.getElementById('taskAgain').textContent, newTask: !!document.getElementById('taskNew') })), { again: 'Try again', newTask: false });
  await page.unroute(TASKS, allFails);
  await api('PUT', '/tasks', { tasks: [task('task-back', 'Back again')] });
  await page.click('#taskAgain');
  await seen('the list', () => !!document.querySelector('#setTasks .pn-row'));
  assert.deepEqual((await rows()).map(r => r.name), ['Back again']);
  await focusOn('taskNew');
  // A page that cannot reach its server: where scheduled tasks run, and no list.
  const away = await open(app, { context: CLOCK });
  try {
    await away.ctx.route(/\/api\//, r => r.abort());
    await away.page.reload(); await away.page.waitForFunction(() => window.__sl && window.__sl.sync && !window.__sl.sync.on() && window.__sl.sync.state() === 'offline');
    await away.sl(() => window.__sl.openTasks());
    await away.page.waitForSelector('#setTasks .task-note');
    assert.deepEqual(await away.page.evaluate(() => ({ text: document.getElementById('setTasks').textContent, list: !!document.querySelector('#setTasks .set-list-wrap'), newTask: !!document.getElementById('taskNew') })),
      { text: 'Scheduled tasks run on your Sleutel server. Open Sleutel through its own web address and sign in to use them.', list: false, newTask: false });
  } finally { await away.close(); }
});

test('on a phone, each row has its next run, Run now and Options', async () => {
  await api('PUT', '/tasks', { tasks: [task('task-phone', 'Morning news', { repeat: 'weekdays', time: '07:30' })] });
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: CLOCK });
  try {
    await phone.sl(() => window.__sl.openTasks());
    await phone.page.waitForSelector('#setTasks .pn-row');
    const look = await phone.page.evaluate(() => {
      const r = document.querySelector('#setTasks .pn-row'), box = n => n.getBoundingClientRect(), main = box(r.querySelector('.pn-main')), col = r.querySelector('.pn-col');
      const seen = n => !!n && n.getClientRects().length > 0 && box(n).right <= innerWidth;
      return { next: col.innerText, under: box(col).top >= main.bottom, run: seen(document.getElementById('taskRun-task-phone')), options: seen(document.getElementById('taskOpts-task-phone')),
        wide: document.documentElement.scrollWidth <= innerWidth };
    });
    assert.deepEqual({ ...look, next: /^Next run: (Today|Tomorrow|Mon|Tue|Wed|Thu|Fri) 07:30$/.test(look.next) }, { next: true, under: true, run: true, options: true, wide: true }, look.next);
  } finally { await phone.close(); }
});

/* ================= the focus ================= */

test('the focus goes back to the button that opened the editor or a panel', async () => {
  await list([task('task-plants', 'Water the plants', { repeat: 'weekly', days: [1, 3, 5] })]);
  // New task, then Esc.
  await page.click('#taskNew'); await page.waitForSelector('#editor[open]'); await page.keyboard.press('Escape'); await closed();
  await focusOn('taskNew');
  // Options › Edit, then Cancel.
  await menu('task-plants', 'Edit'); await page.waitForSelector('#editor[open]'); await page.click('#edCancel'); await closed();
  await focusOn('taskOpts-task-plants');
  // Once more as a browser that does not focus a button when it is clicked: the line of the menu leaves the focus
  // nowhere. A Save draws the list anew, and the new Options button gets it.
  await page.click('#taskOpts-task-plants'); await page.waitForSelector('.menu');
  await page.evaluate(() => { document.activeElement.blur(); [...document.querySelectorAll('.menu [role=menuitem]')].find(b => b.textContent === 'Edit').click(); });
  await page.waitForSelector('#editor[open]');
  await page.fill('#ed-title', 'Water the roses'); await page.click('#edSave'); await closed(); await toast(/^Task saved$/);
  await focusOn('taskOpts-task-plants');
  assert.deepEqual((await rows()).map(r => r.name), ['Water the roses']);

  // Panels: opened by a button, and by a line of a menu (again with the focus nowhere when the line is clicked).
  await page.evaluate(() => document.getElementById('settings').close());
  await page.evaluate(async () => {
    const { openPanel } = await import('/app/ui/panel.js'), { openMenu } = await import('/app/ui/menu.js');
    const fill = body => { body.textContent = 'A panel of the test.'; };
    const add = (id, text, bottom, run) => {
      const b = document.createElement('button'); b.id = id; b.type = 'button'; b.textContent = text; b.onclick = run;
      b.style.cssText = `position:fixed;left:8px;bottom:${bottom}px;z-index:50`; document.body.appendChild(b);
    };
    add('byButton', 'Open the panel', 8, () => openPanel('A test panel', fill));
    add('byMenu', 'A menu', 48, e => openMenu(e.currentTarget, [{ label: 'Show the panel', dialog: true, run: () => openPanel('A test panel', fill) }]));
  });
  const panelClosed = () => page.waitForFunction(() => !document.getElementById('panel').open);
  try {
    await page.click('#byButton'); await page.waitForSelector('#panel[open]');
    assert.equal(await page.textContent('#pnTitle'), 'A test panel');
    await page.keyboard.press('Escape'); await panelClosed();
    await focusOn('byButton');
    await page.click('#byMenu'); await page.waitForSelector('.menu');
    await page.evaluate(() => { document.activeElement.blur(); document.querySelector('.menu [role=menuitem]').click(); });
    await page.waitForSelector('#panel[open]');
    await page.keyboard.press('Escape'); await panelClosed();
    await focusOn('byMenu');
  } finally { await page.evaluate(() => ['byButton', 'byMenu'].forEach(id => { const b = document.getElementById(id); if (b) b.remove(); })); }
});

// The failures above that the tests made themselves (a server that answers 503) are the only messages allowed.
test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource: the server responded with a status of 503/.test(e)), []);
});
