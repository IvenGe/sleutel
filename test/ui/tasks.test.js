'use strict';
// Settings › Scheduled tasks and the task editor. Repeat builds the schedule that the server keeps and plans with
// (api/lib/tasks.js and api/lib/schedule.js, whose own sums these tests use), and the summary says it in words; a
// schedule made before reads Custom and stays as it is; Delete asks first, in the list and in the editor; Run now, Open
// chat, Pause and Resume; the states of the list; the checks of the editor; the focus once an editor or a panel
// closes; and a change made here while another device changes the list, or while the change made here before it is
// still on its way, which only touches the task it is about. The page runs on an English clock of 24 hours, in
// Brussels. The server's own round of the scheduler is off: a task runs by Run now, and a run that is due stays due
// until a test is done with it.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), crypto = require('crypto'), http = require('http');
const { stack, open, done } = require('./lib');
const { nextRun, zoned, fromZoned } = require('../../api/lib/schedule');
const probe = require('./sync-probe');

const TZ = 'Europe/Brussels', CLOCK = { locale: 'en-GB', timezoneId: TZ };
// A door in front of the pretend Claude, for the requests the server makes itself (BASE_ANTHROPIC): while it is shut, the
// run of a task waits there, so that the server runs it for as long as a test needs (as in api/test/api.test.js). The page
// asks the pretend models past it, with a key of its own. Open, the door lets every request through as it came.
const door = { waiting: [], isShut: false, to: null };
door.server = http.createServer((req, res) => {
  const chunks = []; req.on('data', c => chunks.push(c));
  req.on('end', () => {
    const pass = () => {
      const up = http.request({ host: door.to.hostname, port: door.to.port, path: req.url, method: req.method, headers: req.headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      up.on('error', () => res.destroy()); up.end(Buffer.concat(chunks));
    };
    if (door.isShut) door.waiting.push(pass); else pass();
  });
});
door.shut = () => { door.isShut = true; };
door.open = () => { door.isShut = false; door.waiting.splice(0).forEach(pass => pass()); };
let app, ui, page;
before(async () => {
  await new Promise(ok => door.server.listen(0, '127.0.0.1', ok));
  app = await stack({ env: { NO_SCHEDULER: '1', BASE_ANTHROPIC: `http://127.0.0.1:${door.server.address().port}/anthropic/v1` } });
  door.to = new URL(app.url);
  ui = await open(app, { context: CLOCK }); page = ui.page;
  await ui.use('anthropic', 'claude-haiku-5-5');
});
after(async () => { door.open(); if (ui) await ui.close(); if (app) await app.stop(); door.server.close(); await done(); });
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
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Waits until see() gives something true, and gives that; says what it waited for when it never comes.
async function until(see, what, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
const summary = () => page.textContent('#edf-summary');
// The heading of the list, with the number of tasks: 'Tasks (2)'.
const heading = () => page.$eval('#setTasks', b => b.closest('.set-section').querySelector('.set-section-title').textContent);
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
// The list of tasks as the server keeps it on its disk (api/lib/accounts.js and api/lib/tasks.js). A test writes it
// there for what the API never writes itself: a run that is due right now, and a repeat that only another version of
// the server knows.
const tasksFile = () => path.join(app.dataDir, 'users', crypto.createHash('sha256').update(app.email).digest('hex').slice(0, 32), 'tasks.json');
const keep = list => fs.writeFileSync(tasksFile(), JSON.stringify({ tasks: list }));
// The list as the server keeps it on its disk, with the mark of a run (running) that GET /tasks shows only while the run goes on.
const kept = () => JSON.parse(fs.readFileSync(tasksFile(), 'utf8')).tasks;
// Holds the next request to url until the function this gives is called, as a slow network does.
async function hold(url) {
  let go;
  const held = new Promise(r => { go = r; });
  await page.route(url, async r => { await held; await r.continue(); }, { times: 1 });
  return go;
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
      // Model: which of the models the server can ask does the task (the tests at the end of this file).
      { title: 'New scheduled task', save: 'Create task', size: 'dlg-m', labels: ['Name', 'What Sleutel should do', 'Model', 'Time', 'Repeat', 'Search the web first'], time: '07:30', repeat: 'weekdays', web: true });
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
  // The server keeps 80 characters of a name: the field takes no more, so that a name is never cut off unseen.
  await page.fill('#ed-title', 'Every morning: a summary of the news about renewable energy in Belgium and the Netherlands, in five points');
  assert.equal(await page.inputValue('#ed-title'), 'Every morning: a summary of the news about renewable energy in Belgium and the N');
  await page.fill('#ed-title', 'Checks'); await page.click('#edSave');
  assert.deepEqual(await said(), { under: [['ed-prompt-err', 'Write what Sleutel should do.']], focus: 'ed-prompt' });
  // So does what it should do, of which the server keeps 20000 characters.
  const long = 'say: ' + 'Summarise the news of the day in five points, with links. '.repeat(400);
  await page.fill('#ed-prompt', long);
  const typed = await page.inputValue('#ed-prompt');
  assert.deepEqual([typed.length, long.startsWith(typed)], [20000, true]);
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
  assert.equal(await heading(), 'Tasks (3)');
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
  assert.equal(await heading(), 'Tasks (2)');
  // A delete the server does not take: the task stays, and a message says so.
  await page.route(TASKS, putFails);
  await menu('task-report', 'Delete'); await question(); await page.click('#cfYes');
  await toast(/^The task could not be deleted\. Try again\.$/);
  await page.unroute(TASKS, putFails);
  assert.deepEqual((await rows()).map(r => r.name), ['Weekly report', 'Morning news']);
  assert.deepEqual((await tasks()).map(t => t.id), ['task-report', 'task-news']);
  assert.equal(await heading(), 'Tasks (2)');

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
  assert.equal(await heading(), 'Tasks (1)');
  // The last task: the list is empty, and the focus goes to New task.
  await menu('task-news', 'Delete'); await question(); await page.click('#cfYes');
  await seen('the empty list', () => /No scheduled tasks yet\./.test(document.getElementById('setTasks').textContent));
  assert.deepEqual(await tasks(), []);
  await focusOn('taskNew');
  assert.equal(await heading(), 'Tasks');      // no count without tasks
});

test('the Delete of the question is red', async () => {
  await list([task('task-red', 'Red check')]);
  await menu('task-red', 'Delete'); await question();
  const red = await page.$eval('#cfYes', b => b.classList.contains('btn-danger-solid') && !b.classList.contains('btn-primary'));
  await page.click('#cfNo');
  assert.ok(red, 'Delete task is red');
});

test('Run now says Running… and then how it went; Open chat, Pause and Resume', async () => {
  await list([task('task-quick', 'Quick check', { prompt: 'say: All is well.', web: false }), task('task-broken', 'Broken check', { prompt: 'fail: 500 The model is out for a moment.', web: false })]);
  let r = await rows();
  // Run now names its task, as Options does, so that a screen reader and voice control tell the rows apart.
  assert.deepEqual(r.map(x => [x.name, x.lines, x.buttons]), [['Quick check', ['Every day at 08:00 · Claude Haiku 5.5'], ['Run now Quick check', 'Options for Quick check']],
    ['Broken check', ['Every day at 08:00 · Claude Haiku 5.5'], ['Run now Broken check', 'Options for Broken check']]]);
  assert.ok(r.every(x => /^(Today|Tomorrow) 08:00$/.test(x.next)), r.map(x => x.next).join(', '));
  // Before its first run, Open chat says where the result will be, and Settings stays.
  await menu('task-quick', 'Open chat'); await toast(/^The chat appears after the first run\.$/);
  assert.equal(await page.evaluate(() => document.getElementById('settings').open), true);

  // While it runs, Run now says Running… and takes no press (aria-disabled, so that it keeps the focus).
  await page.click('#taskRun-task-quick');
  await seen('Running…', () => { const b = document.getElementById('taskRun-task-quick'); return !!b && b.getAttribute('aria-disabled') === 'true' && b.textContent === 'Running…'; }, null, 5000);
  assert.equal(await page.getAttribute('#taskRun-task-quick', 'aria-label'), 'Running… Quick check');
  await toast(/^Done\. The result is in the chat of the task\.$/);
  await seen('Run now again', () => { const b = document.getElementById('taskRun-task-quick'); return !!b && !b.hasAttribute('aria-disabled') && b.textContent === 'Run now'; });
  assert.equal(await page.getAttribute('#taskRun-task-quick', 'aria-label'), 'Run now Quick check');
  r = await rows();
  assert.match(r[0].lines[1], /^Last run: done, today at \d\d:\d\d$/); assert.deepEqual(r[0].bad, []);
  // A run that fails: the toast says why, and the line of the last run is red.
  await page.click('#taskRun-task-broken');
  await toast(/^The task failed: .*The model is out for a moment\./);
  await seen('the failed run in the list', () => !!document.querySelector('#setTasks .pn-row .task-bad'));
  r = await rows();
  assert.match(r[1].bad[0] || '', /^Last run failed, today at \d\d:\d\d: .*The model is out for a moment\./);

  // Open chat: Settings closes, and the chat of the task shows its result, with the focus in its message box, also
  // when Settings was opened with the account button.
  await page.evaluate(() => document.getElementById('settings').close());
  await page.click('#openSettings'); await page.click('#tab-tasks'); await page.waitForSelector('#taskOpts-task-quick');
  await menu('task-quick', 'Open chat');
  await page.waitForFunction(() => !document.getElementById('settings').open);
  await seen('the chat of the task', () => [...document.querySelectorAll('.msg-assistant')].some(m => /All is well\./.test(m.textContent)));
  await sleep(100);                                   // the browser says a moment later that Settings closed
  assert.equal(await page.evaluate(() => document.activeElement.id), 'input');

  // Pause and Resume, in Options.
  await list();
  await menu('task-quick', 'Pause'); await toast(/^Task paused$/);
  assert.equal((await tasks()).find(t => t.id === 'task-quick').enabled, false);
  await seen('Paused', () => /Paused$/.test(document.querySelector('#setTasks .pn-row .pn-col').textContent));
  assert.deepEqual(await menu('task-quick'), ['Open chat', 'Run history', 'Resume', 'Edit', '!Delete']);      // it ran: its history is there
  await menu('task-quick', 'Resume'); await toast(/^Task resumed$/);
  assert.equal((await tasks()).find(t => t.id === 'task-quick').enabled, true);
  await seen('the next run again', () => /(Today|Tomorrow) 08:00$/.test(document.querySelector('#setTasks .pn-row .pn-col').textContent));
  await focusOn('taskOpts-task-quick');
});

// Run now is pressed with the keyboard: while the task runs, the button says Running… and takes no press, and the focus
// stays on it (a disabled button would drop the focus to the page for as long as the run takes); once the run has
// ended it says Run now again, with the focus still there. A run the server says is going on, when the list is drawn
// anew, takes no press either.
test('Run now keeps the focus while the task runs, and a second press does not run it again', async () => {
  await list([task('task-keys', 'Keyboard check', { prompt: 'say: Ran from the keyboard.', web: false })]);
  const runs = () => app.model.requests.filter(r => /Ran from the keyboard\./.test(r.said || '')).length;
  const at = () => page.evaluate(() => { const a = document.activeElement; return { id: a.id, text: a.textContent, busy: a.getAttribute('aria-disabled'), disabled: !!a.disabled }; });
  await page.focus('#taskRun-task-keys'); await page.keyboard.press('Enter');
  await seen('Running…', () => { const b = document.getElementById('taskRun-task-keys'); return !!b && b.textContent === 'Running…'; }, null, 5000);
  await sleep(600);
  assert.deepEqual(await at(), { id: 'taskRun-task-keys', text: 'Running…', busy: 'true', disabled: false });
  await page.keyboard.press('Enter');
  await toast(/^Done\. The result is in the chat of the task\.$/);
  await seen('Run now again', () => { const b = document.getElementById('taskRun-task-keys'); return !!b && b.textContent === 'Run now' && !b.hasAttribute('aria-disabled'); });
  await focusOn('taskRun-task-keys');
  assert.equal(runs(), 1, 'the second press ran nothing');
  // Drawn anew while the server says it runs: Running…, and a press does not start it.
  await page.route(TASKS, r => r.request().method() === 'GET'
    ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ tasks: [task('task-keys', 'Keyboard check', { lastResult: 'running' })] }) }) : r.fallback());
  await page.evaluate(() => window.__sl.refreshPart('setTasks'));
  await seen('Running… from the server', () => { const b = document.getElementById('taskRun-task-keys'); return !!b && b.textContent === 'Running…' && b.getAttribute('aria-disabled') === 'true'; });
  assert.equal(await page.getAttribute('#taskRun-task-keys', 'aria-label'), 'Running… Keyboard check');
  const posts = [], post = q => { if (q.method() === 'POST' && /\/api\/tasks\/task-keys\/run$/.test(q.url())) posts.push(q.url()); };
  page.on('request', post);
  try {
    await page.focus('#taskRun-task-keys'); await page.keyboard.press('Enter'); await sleep(300);
    assert.deepEqual(posts, []);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'taskRun-task-keys');
  } finally { page.off('request', post); await page.unroute(TASKS); }
});

test('the states: no tasks yet, a server that does not answer, and no server', async () => {
  await list([]);
  await seen('the empty list', () => /No scheduled tasks yet\./.test(document.getElementById('setTasks').textContent));
  assert.equal(await page.textContent('#taskNew'), 'New task');
  // A server that does not answer: the list says so, without New task, and Try again asks it again. Changed on purpose
  // in the IMPROVE3 part 4 fix round: it said 'The server could not be reached.' for every failure, and now says why in
  // the words of the rest of the page (core/server.js serverWords).
  await page.route(TASKS, allFails);
  await page.evaluate(() => window.__sl.refreshPart('setTasks'));
  await seen('the message', () => /The scheduled tasks could not be loaded\. The Sleutel server did not answer properly \(error 503\)\. Try again in a moment\./.test(document.getElementById('setTasks').textContent));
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

test('on a phone, each row has its next run, Run now and Options, as high as a finger needs, and the days fit one row', async () => {
  await api('PUT', '/tasks', { tasks: [task('task-phone', 'Morning news', { repeat: 'weekdays', time: '07:30' })] });
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { ...CLOCK, hasTouch: true, isMobile: true } });
  try {
    await phone.sl(() => window.__sl.openTasks());
    await phone.page.waitForSelector('#setTasks .pn-row');
    const look = await phone.page.evaluate(() => {
      const r = document.querySelector('#setTasks .pn-row'), box = n => n.getBoundingClientRect(), main = box(r.querySelector('.pn-main')), col = r.querySelector('.pn-col');
      const seen = n => !!n && n.getClientRects().length > 0 && box(n).right <= innerWidth;
      return { next: col.innerText, under: box(col).top >= main.bottom, run: seen(document.getElementById('taskRun-task-phone')), options: seen(document.getElementById('taskOpts-task-phone')),
        wide: document.documentElement.scrollWidth <= innerWidth,
        high: ['taskRun-task-phone', 'taskOpts-task-phone', 'taskNew'].map(id => [id, Math.round(box(document.getElementById(id)).height)]) };
    });
    assert.deepEqual({ ...look, next: /^Next run: (Today|Tomorrow|Mon|Tue|Wed|Thu|Fri) 07:30$/.test(look.next) },
      { next: true, under: true, run: true, options: true, wide: true, high: [['taskRun-task-phone', 40], ['taskOpts-task-phone', 40], ['taskNew', 40]] }, look.next);
    // On these days: Mon to Sun on one row, each as wide as a finger.
    await phone.page.click('#taskNew'); await phone.page.waitForSelector('#editor[open]');
    await phone.page.selectOption('#ed-repeat', 'days');
    const days = await phone.page.$$eval('#ed-days label', ls => ls.map(l => { const r = l.getBoundingClientRect(); return { day: l.textContent, top: Math.round(r.top), width: Math.round(r.width), right: r.right }; }));
    assert.deepEqual(days.map(d => d.day), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    assert.equal(new Set(days.map(d => d.top)).size, 1, JSON.stringify(days));
    assert.ok(days.every(d => d.width >= 40), JSON.stringify(days));
    assert.ok(await phone.page.evaluate(right => { const b = document.getElementById('edBody'); return right <= b.getBoundingClientRect().right && b.scrollWidth <= b.clientWidth; }, days[6].right));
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
  // (The Options button of before has the focus until the list is drawn anew: the one after it is the one that counts.)
  await seen('the list drawn anew', () => [...document.querySelectorAll('#setTasks .pn-row b')].some(b => b.textContent === 'Water the roses'));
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

test('New task keeps the focus while the list is drawn anew, and the heading counts what another device added', async () => {
  await list([task('task-a', 'Alpha'), task('task-b', 'Beta')]);
  assert.equal(await heading(), 'Tasks (2)');
  // The button is marked: a new one in its place (which the list would focus for a moment after a change) has no mark.
  await page.focus('#taskNew');
  await page.evaluate(() => { document.getElementById('taskNew').dataset.mark = 'before'; });
  // The settings of another device come in (the page draws its parts anew), and another device adds a task.
  await api('PUT', '/tasks', { tasks: [...await tasks(), task('task-c', 'Gamma')] });
  await page.evaluate(async () => (await import('/app/ui/settings-pages.js')).repaintOpenPage());
  await seen('the third task', () => document.querySelectorAll('#setTasks .pn-row').length === 3);
  assert.equal(await heading(), 'Tasks (3)');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.id, document.activeElement.dataset.mark]), ['taskNew', 'before']);      // the same button, still focused
  await page.keyboard.press('Enter'); await page.waitForSelector('#editor[open]');
  assert.equal(await page.textContent('#edTitle'), 'New scheduled task');
  await page.keyboard.press('Escape'); await closed();
  await focusOn('taskNew');
});

/* ================= the server that refuses, or does not answer ================= */

test('a save the server refuses, or whose answer is lost, keeps the editor with what was typed, and adds the task once', async () => {
  await list([]);
  await page.click('#taskNew'); await page.waitForSelector('#editor[open]');
  await page.fill('#ed-title', 'Kept text'); await page.fill('#ed-prompt', 'say: kept'); await page.selectOption('#ed-repeat', 'weekend'); await page.setChecked('#ed-web', false);
  const editor = () => page.evaluate(() => ({ open: document.getElementById('editor').open, line: document.querySelector('#edBody [role=alert]').textContent,
    values: ['title', 'prompt', 'time', 'repeat'].map(id => document.getElementById('ed-' + id).value).concat(document.getElementById('ed-web').checked),
    save: document.getElementById('edSave').textContent, busy: document.getElementById('edForm').getAttribute('aria-busy') }));
  const KEPT = { open: true, line: 'The task could not be saved. Try again.', values: ['Kept text', 'say: kept', '07:30', 'weekend', false], save: 'Create task', busy: null };
  // Refused: nothing is kept, and the editor says so with what was typed.
  let puts = 0;
  const refuse = r => { if (r.request().method() !== 'PUT') return r.fallback(); puts++; return putFails(r); };
  await page.route(TASKS, refuse);
  await page.click('#edSave');
  await seen('the refused save', () => document.querySelector('#edBody [role=alert]').textContent !== '');
  await page.unroute(TASKS, refuse);
  assert.deepEqual(await editor(), KEPT);
  assert.equal(puts, 1); assert.deepEqual(await tasks(), []);
  // Kept by the server, but its answer is lost on the way back: the editor cannot know, and says it could not be saved.
  const lose = async r => { if (r.request().method() !== 'PUT') return r.fallback(); puts++; await r.fetch(); return r.abort('failed'); };
  await page.route(TASKS, lose);
  await page.click('#edSave');
  await seen('the save with the lost answer', () => document.querySelector('#edBody [role=alert]').textContent !== '' && !document.getElementById('edForm').hasAttribute('aria-busy'));
  await page.unroute(TASKS, lose);
  assert.deepEqual(await editor(), KEPT);
  assert.equal(puts, 2); assert.equal((await tasks()).filter(t => t.title === 'Kept text').length, 1);
  // The list hears of it (as after a sync), and Save once more takes its place instead of adding the task again.
  await page.evaluate(() => window.__sl.refreshPart('setTasks'));
  await seen('the kept task in the list', () => [...document.querySelectorAll('#setTasks .pn-row b')].some(b => b.textContent === 'Kept text'));
  await page.click('#edSave'); await closed(); await toast(/^Task saved$/);
  const kept = (await tasks()).filter(t => t.title === 'Kept text');
  assert.deepEqual(kept.map(t => [t.repeat, t.web]), [['weekend', false]]);
  assert.deepEqual((await rows()).map(r => r.name), ['Kept text']);
});

test('a save the server does not answer says Saving…, and after 20 seconds stops waiting, with what was typed kept', async () => {
  // A device on a network that holds the save: the test moves its clock on by the 20 seconds.
  const slow = await open(app, { context: CLOCK }), p = slow.page;
  try {
    await p.clock.install(); await slow.reload();
    let held = 0;
    await p.route(TASKS, r => { if (r.request().method() !== 'PUT') return r.fallback(); held++; });      // the PUT gets no answer
    await slow.sl(() => window.__sl.openTasks()); await p.waitForSelector('#setTasks .set-list-wrap');
    await p.click('#taskNew'); await p.waitForSelector('#editor[open]');
    await p.fill('#ed-title', 'Held up'); await p.fill('#ed-prompt', 'say: held up');
    const state = () => p.evaluate(() => ({ save: document.getElementById('edSave').textContent, busy: document.getElementById('edForm').getAttribute('aria-busy'),
      off: ['edSave', 'edCancel', 'edClose', 'edDelete'].filter(id => document.getElementById(id).getAttribute('aria-disabled') === 'true'),
      focus: document.activeElement.id, open: document.getElementById('editor').open, title: document.getElementById('ed-title').value,
      line: document.querySelector('#edBody [role=alert]').textContent }));
    await p.click('#edSave');
    await p.waitForFunction(() => document.getElementById('edSave').textContent === 'Saving…');
    assert.deepEqual(await state(), { save: 'Saving…', busy: 'true', off: ['edSave', 'edCancel', 'edClose', 'edDelete'], focus: 'edSave', open: true, title: 'Held up', line: '' });
    // On purpose: the save asks the server for its list first (a GET) and sends the list (the PUT) once that came back,
    // so the PUT is waited for: read at once, held was 0 whenever that GET was slow.
    await until(() => held === 1, 'the PUT of the save');
    // Esc, Cancel and Close wait as well, so that what was typed is not lost while it may still be kept; a second
    // Save sends nothing.
    await p.keyboard.press('Escape');
    for (const id of ['edCancel', 'edClose', 'edSave']) await p.click('#' + id, { force: true });
    await sleep(500);                                   // a second save would have sent its GET and its PUT by now
    assert.equal((await state()).open, true); assert.equal(held, 1);
    // 20 seconds without an answer: the request stops, and the editor says so, with what was typed.
    await p.clock.fastForward(20000);
    await p.waitForFunction(() => document.querySelector('#edBody [role=alert]').textContent !== '');
    assert.deepEqual(await state(), { save: 'Create task', busy: null, off: [], focus: 'edSave', open: true, title: 'Held up', line: 'The task could not be saved. Try again.' });
    assert.ok(!(await tasks()).some(t => t.title === 'Held up'));
    // The way out is open again: Cancel asks first, since something was typed.
    await p.click('#edCancel'); await p.waitForSelector('#confirm[open]');
    assert.equal(await p.textContent('#cfTitle'), 'Discard your changes?');
    await p.click('#cfYes'); await p.waitForFunction(() => !document.getElementById('editor').open);
    assert.deepEqual(slow.errors, []);
  } finally { await slow.close(); }
});

test('a Pause or Resume the server refuses leaves the task as it was, and says so', async () => {
  await list([task('task-calm', 'Calm check')]);
  const next = async () => (await rows())[0].next;
  const before = await next();
  assert.match(before, /^(Today|Tomorrow) 08:00$/);
  await page.route(TASKS, putFails);
  await menu('task-calm', 'Pause'); await toast(/^The task could not be changed\. Try again\.$/);
  await page.unroute(TASKS, putFails);
  assert.equal(await next(), before);
  assert.deepEqual(await menu('task-calm'), ['Open chat', 'Pause', 'Edit', '!Delete']);
  assert.equal((await tasks())[0].enabled, true);
  // Paused; then a Resume that is refused: still paused.
  await menu('task-calm', 'Pause'); await toast(/^Task paused$/);
  await seen('Paused', () => /Paused$/.test(document.querySelector('#setTasks .pn-row .pn-col').textContent));
  await page.route(TASKS, putFails);
  await menu('task-calm', 'Resume'); await toast(/^The task could not be changed\. Try again\.$/);
  await page.unroute(TASKS, putFails);
  assert.equal(await next(), 'Paused');
  assert.deepEqual(await menu('task-calm'), ['Open chat', 'Resume', 'Edit', '!Delete']);
  assert.equal((await tasks())[0].enabled, false);
  await focusOn('taskOpts-task-calm');
});

/* ================= another device, meanwhile ================= */

// The list here was drawn before another device of the same person changed it: a change made here is made to the list
// as the server has it now, to the task with that id, and to what was changed here only.

test('a Save in the editor writes what was changed in it, to that task as the server has it now: what another device added or changed meanwhile stays', async () => {
  await list([task('task-news', 'Morning news'), task('task-plants', 'Water the plants')]);
  await menu('task-news', 'Edit'); await page.waitForSelector('#editor[open]');
  // While the editor is open, another device pauses this task and moves it to 09:15, renames the other one, and adds one.
  const now = await tasks(), one = id => now.find(t => t.id === id);
  await api('PUT', '/tasks', { tasks: [{ ...one('task-news'), enabled: false, time: '09:15' }, { ...one('task-plants'), title: 'Water the roses' }, task('task-evening', 'Evening digest', { time: '19:00' })] });
  await page.fill('#ed-prompt', 'say: the changed prompt');
  await page.click('#edSave'); await closed(); await toast(/^Task saved$/);
  assert.deepEqual((await tasks()).map(t => [t.id, t.title, t.prompt, t.time, t.enabled]), [['task-news', 'Morning news', 'say: the changed prompt', '09:15', false],
    ['task-plants', 'Water the roses', 'say: Water the plants', '08:00', true], ['task-evening', 'Evening digest', 'say: Evening digest', '19:00', true]]);
  await seen('the list as the server has it', () => document.querySelectorAll('#setTasks .pn-row').length === 3);
  assert.deepEqual((await rows()).map(r => [r.name, r.next === 'Paused']), [['Morning news', true], ['Water the roses', false], ['Evening digest', false]]);
  await focusOn('taskOpts-task-news');
});

test('Pause and Resume change that task only: what another device added, deleted or renamed meanwhile stays so', async () => {
  await list([task('task-news', 'Morning news'), task('task-noon', 'Noon check', { time: '12:00', repeat: 'weekdays' })]);
  // Another device renames this task and adds one; the row here still says what it said.
  await api('PUT', '/tasks', { tasks: [{ ...(await tasks())[0], title: 'Morning headlines' }, (await tasks())[1], task('task-tea', 'Tea time', { time: '16:00' })] });
  await menu('task-news', 'Pause'); await toast(/^Task paused$/);
  assert.deepEqual((await tasks()).map(t => [t.title, t.enabled]), [['Morning headlines', false], ['Noon check', true], ['Tea time', true]]);
  await seen('the list as the server has it', () => document.querySelectorAll('#setTasks .pn-row').length === 3);
  assert.deepEqual((await rows()).map(r => [r.name, r.next === 'Paused']), [['Morning headlines', true], ['Noon check', false], ['Tea time', false]]);
  // Another device deletes Noon check; Resume here does not bring it back.
  await api('PUT', '/tasks', { tasks: (await tasks()).filter(t => t.id !== 'task-noon') });
  await menu('task-news', 'Resume'); await toast(/^Task resumed$/);
  assert.deepEqual((await tasks()).map(t => [t.title, t.enabled]), [['Morning headlines', true], ['Tea time', true]]);
  await seen('the list without Noon check', () => !document.getElementById('taskOpts-task-noon'));
  await focusOn('taskOpts-task-news');
});

test('Delete takes away that task only: a task another device added meanwhile stays, and one it deleted already counts as deleted', async () => {
  await list([task('task-a', 'Alpha'), task('task-b', 'Beta')]);
  await api('PUT', '/tasks', { tasks: [...await tasks(), task('task-c', 'Gamma')] });
  await menu('task-a', 'Delete'); await question(); await page.click('#cfYes'); await toast(/^Task deleted$/);
  assert.deepEqual((await tasks()).map(t => t.id), ['task-b', 'task-c']);
  await seen('Gamma in the list', () => !!document.getElementById('taskOpts-task-c'));
  // Beta is deleted by another device while its row is still here: Delete says it is done, and brings nothing back.
  await api('PUT', '/tasks', { tasks: (await tasks()).filter(t => t.id !== 'task-b') });
  await menu('task-b', 'Delete'); await question(); await page.click('#cfYes'); await toast(/^Task deleted$/);
  assert.deepEqual((await tasks()).map(t => t.id), ['task-c']);
  await seen('the list without Beta', () => !document.getElementById('taskOpts-task-b'));
  await focusOn('taskOpts-task-c');
});

test('a Save or a Pause of a task that another device deleted meanwhile does not bring it back, and says so', async () => {
  const GONE = /^This task was deleted in the meantime, so the change was not saved\.$/;
  await list([task('task-gone', 'Gone soon'), task('task-stays', 'Stays')]);
  await menu('task-gone', 'Edit'); await page.waitForSelector('#editor[open]');
  await api('PUT', '/tasks', { tasks: (await tasks()).filter(t => t.id !== 'task-gone') });
  await page.fill('#ed-prompt', 'say: a later change');
  await page.click('#edSave'); await closed(); await toast(GONE);
  assert.deepEqual((await tasks()).map(t => t.id), ['task-stays']);
  await seen('the list without it', () => !document.getElementById('taskOpts-task-gone'));
  await focusOn('taskOpts-task-stays');
  // Pause in the row of a task that another device deleted after the list was drawn: the same.
  await api('PUT', '/tasks', { tasks: [...await tasks(), task('task-later', 'Gone later')] });
  await page.evaluate(() => window.__sl.refreshPart('setTasks'));
  await seen('its row', () => !!document.getElementById('taskOpts-task-later'));
  await api('PUT', '/tasks', { tasks: (await tasks()).filter(t => t.id !== 'task-later') });
  await menu('task-later', 'Pause'); await toast(GONE);
  assert.deepEqual((await tasks()).map(t => [t.id, t.enabled]), [['task-stays', true]]);
  await seen('the list without it', () => !document.getElementById('taskOpts-task-later'));
  await focusOn('taskOpts-task-stays');
});

test('Run now that loads the list again behind an open editor: a Save keeps the change, and Delete there asks first and deletes the task', async () => {
  await list([task('task-run', 'Morning news', { prompt: 'say: the first prompt', web: false })]);
  // Run now, and the editor opened while the task runs (the server hears of the run once the editor is open); gives back
  // once the run has ended and the list behind the editor has been loaded again with what the run left.
  const editDuringRun = async () => {
    const go = await hold(/\/api\/tasks\/task-run\/run$/);
    await page.click('#taskRun-task-run');
    await menu('task-run', 'Edit'); await page.waitForSelector('#editor[open]');
    await go();
    await toast(/^Done\. The result is in the chat of the task\.$/);
    await seen('the list loaded again after the run', () => { const b = document.getElementById('taskRun-task-run'); return !!b && !b.hasAttribute('aria-disabled') && /Last run: done/.test(document.getElementById('setTasks').textContent); });
  };
  await editDuringRun();
  await page.fill('#ed-prompt', 'say: the changed prompt');
  await page.click('#edSave'); await closed(); await toast(/^Task saved$/);
  assert.deepEqual((await tasks()).map(t => [t.title, t.prompt, t.lastResult]), [['Morning news', 'say: the changed prompt', 'ok']]);
  await editDuringRun();
  await page.click('#edDelete');
  assert.deepEqual(await question(), { title: 'Delete this task?', text: '“Morning news” and what it should do are removed from the server. The chat with its results stays.', yes: 'Delete task' });
  await page.click('#cfNo');
  assert.equal((await tasks()).length, 1);      // No keeps it
  await page.click('#edDelete'); await question(); await page.click('#cfYes');
  await closed(); await toast(/^Task deleted$/);
  assert.deepEqual(await tasks(), []);
  await seen('the empty list', () => /No scheduled tasks yet\./.test(document.getElementById('setTasks').textContent));
});

// On a slow network a change made here can still be on its way when the next one is made. Each sends the whole list,
// so a second change made from the list as it was before the first one landed would undo that one.
test('two changes made here one after the other on a slow network: the second waits for the first, and both are kept', async () => {
  // The first list the page sends is held on its way until go() lets it go; landed counts the lists the server took.
  let go = null, landed = 0;
  const slow = async r => {
    if (r.request().method() !== 'PUT') return r.fallback();
    if (!go) await new Promise(ok => { go = ok; });
    const answer = await r.fetch(); landed++; await r.fulfill({ response: answer });
  };
  // Every message the page shows from now on, in order.
  const listen = () => page.evaluate(() => {
    const t = document.getElementById('toast'), said = window.__said = [];
    if (window.__hear) window.__hear.disconnect();
    (window.__hear = new MutationObserver(rs => rs.forEach(r => { if (r.addedNodes.length) said.push(t.textContent); }))).observe(t, { childList: true });
  });
  const said = () => page.evaluate(() => window.__said);
  // The rows: the name and the next run, without the day of a run that is planned.
  const nextRuns = async () => (await rows()).map(r => [r.name, r.next.replace(/^(Today|Tomorrow) /, '')]);
  // Alpha and Beta, both daily at 08:00, on the server and in the list.
  const fresh = async () => {
    await api('PUT', '/tasks', { tasks: [task('task-a', 'Alpha'), task('task-b', 'Beta')] });
    await page.evaluate(async () => { await window.__sl.openTasks(); await window.__sl.refreshPart('setTasks'); });
    await seen('Alpha and Beta, neither paused',
      () => document.querySelectorAll('#setTasks .pn-row').length === 2 && !/Paused/.test(document.getElementById('setTasks').textContent));
    go = null; landed = 0; await listen();
  };
  await page.route(TASKS, slow);
  try {
    // Pause Alpha, and Pause Beta while the Pause of Alpha is on its way.
    await fresh();
    await menu('task-a', 'Pause'); await until(() => go, 'the Pause of Alpha on its way');
    await menu('task-b', 'Pause');
    await sleep(1000);                                             // a second later, Alpha is still on its way
    go(); await until(() => landed === 2, 'both changes at the server');
    assert.deepEqual((await tasks()).map(t => [t.title, t.enabled]), [['Alpha', false], ['Beta', false]]);
    await seen('both rows paused', () => [...document.querySelectorAll('#setTasks .pn-row .pn-col')].every(c => /Paused$/.test(c.textContent)));
    assert.deepEqual(await nextRuns(), [['Alpha', 'Paused'], ['Beta', 'Paused']]);
    assert.deepEqual(await said(), ['Task paused', 'Task paused']);
    // Pause Alpha, and while it is on its way a new prompt for Beta, saved in its editor, which says Saving… meanwhile.
    await fresh();
    await menu('task-a', 'Pause'); await until(() => go, 'the Pause of Alpha on its way');
    await menu('task-b', 'Edit'); await page.waitForSelector('#editor[open]');
    await page.fill('#ed-prompt', 'say: Beta, changed'); await page.click('#edSave');
    await sleep(1000);                                             // a second later, Alpha is still on its way
    const meanwhile = await page.evaluate(() => document.getElementById('editor').open && document.getElementById('edSave').textContent);
    go(); await until(() => landed === 2, 'both changes at the server');
    assert.deepEqual((await tasks()).map(t => [t.title, t.enabled, t.prompt]), [['Alpha', false, 'say: Alpha'], ['Beta', true, 'say: Beta, changed']]);
    await closed();
    await seen('Alpha paused', () => /Paused$/.test(document.querySelector('#setTasks .pn-row .pn-col').textContent));
    assert.deepEqual(await nextRuns(), [['Alpha', 'Paused'], ['Beta', '08:00']]);
    assert.deepEqual(await said(), ['Task paused', 'Task saved']);
    assert.equal(meanwhile, 'Saving…');
  } finally {
    await page.unroute(TASKS, slow);
    await page.evaluate(() => { if (window.__hear) window.__hear.disconnect(); });
  }
});

/* ================= a schedule the server keeps ================= */

test('a schedule that only another version of the server knows reads Custom, and stays so through a save and a run', async () => {
  await list([]);
  const moon = task('task-moon', 'Moon report', { repeat: 'monthly', time: '06:45', prompt: 'say: The moon is full.', web: false });
  keep([{ ...moon, nextRun: nextRun(moon, Date.now()) }]);
  await page.evaluate(() => window.__sl.refreshPart('setTasks'));
  await seen('its row', () => !!document.getElementById('taskOpts-task-moon'));
  const before = (await tasks())[0];
  // The server runs it every day, and the row and the editor say so.
  assert.equal((await rows())[0].lines[0], 'Every day at 06:45 · Claude Haiku 5.5');
  const repeat = () => page.evaluate(() => { const s = document.getElementById('ed-repeat'); return [s.value, s.selectedOptions[0].textContent]; });
  await menu('task-moon', 'Edit'); await page.waitForSelector('#editor[open]');
  assert.deepEqual(await repeat(), ['custom', 'Custom: every day']);
  await page.fill('#ed-title', 'Moon report, renamed');
  await page.click('#edSave'); await closed(); await toast(/^Task saved$/);
  let t = (await tasks())[0];
  assert.deepEqual([t.title, t.repeat, t.days, t.time, t.nextRun], ['Moon report, renamed', 'monthly', [], '06:45', before.nextRun]);
  // A run writes down how it went, and leaves the schedule as it is.
  await seen('Run now', () => { const b = document.getElementById('taskRun-task-moon'); return !!b && !b.hasAttribute('aria-disabled'); });
  await page.click('#taskRun-task-moon'); await toast(/^Done\. The result is in the chat of the task\.$/);
  t = (await tasks())[0];
  assert.deepEqual([t.repeat, t.lastResult], ['monthly', 'ok']);
  await seen('Run now again', () => { const b = document.getElementById('taskRun-task-moon'); return !!b && !b.hasAttribute('aria-disabled'); });
  await menu('task-moon', 'Edit'); await page.waitForSelector('#editor[open]');
  assert.deepEqual(await repeat(), ['custom', 'Custom: every day']);
  await page.click('#edCancel'); await closed();
});

test('a run that is due is not skipped when a Save writes the same schedule another way', async () => {
  // Both were due a minute ago, and the round of the scheduler would start them now. On these days, Monday to Friday,
  // becomes Weekdays; and a Custom every day on Tue and Thu becomes On these days, Tue and Thu.
  const due = Date.now() - 60e3;
  await list([]);
  keep([task('task-week', 'Workday check', { repeat: 'weekly', days: [1, 2, 3, 4, 5], time: '07:30', nextRun: due }),
    task('task-two', 'Tuesday and Thursday', { repeat: 'daily', days: [4, 2], time: '18:00', nextRun: due })]);
  await page.evaluate(() => window.__sl.refreshPart('setTasks'));
  await seen('their rows', () => document.querySelectorAll('#setTasks .pn-row').length === 2);
  await menu('task-week', 'Edit'); await page.waitForSelector('#editor[open]');
  assert.equal(await page.inputValue('#ed-repeat'), 'days');
  await page.selectOption('#ed-repeat', 'weekdays');
  await page.click('#edSave'); await closed(); await toast(/^Task saved$/);
  await seen('the list drawn anew', () => /Every weekday at 07:30/.test(document.getElementById('setTasks').textContent));
  await menu('task-two', 'Edit'); await page.waitForSelector('#editor[open]');
  assert.equal(await page.inputValue('#ed-repeat'), 'custom');
  await page.selectOption('#ed-repeat', 'days');
  assert.deepEqual(await page.$$eval('#ed-days input:checked', cs => cs.map(c => c.parentElement.textContent)), ['Tue', 'Thu']);
  await page.click('#edSave'); await closed(); await toast(/^Task saved$/);
  assert.deepEqual((await tasks()).map(t => [t.repeat, t.days, t.nextRun]), [['weekdays', [], due], ['weekly', [2, 4], due]]);
});

/* ================= what a row says ================= */

test('a task that ran once says Done, with its last run', async () => {
  await list([task('task-once', 'Once only', { repeat: 'once', time: '06:00', prompt: 'say: Once is enough.', web: false })]);
  // It runs, and the server turns it off after its one run.
  await api('POST', '/tasks/task-once/run', {});
  const [ran] = await until(async () => { const l = await tasks(); return l[0].lastResult === 'ok' && l; }, 'the run to end');
  await api('PUT', '/tasks', { tasks: [{ ...ran, enabled: false }] });
  await page.evaluate(() => window.__sl.refreshPart('setTasks'));
  await seen('Done', () => /Done$/.test(document.querySelector('#setTasks .pn-row .pn-col').textContent));
  const [r] = await rows();
  assert.equal(r.next, 'Done');
  assert.deepEqual([r.lines[0], r.lines[1].replace(/\d\d:\d\d$/, 'HH:MM')], ['Once at 06:00 · Claude Haiku 5.5', 'Last run: done, today at HH:MM']);
  assert.deepEqual(await menu('task-once'), ['Open chat', 'Run history', 'Resume', 'Edit', '!Delete']);      // it ran by hand: its history is there
});

test('a search of a long list stays while the list is drawn anew, and the focus goes to a row that it shows', async () => {
  await list(Array.from({ length: 12 }, (_, i) => task('task-n' + i, (i % 2 ? 'Report ' : 'News ') + i)));
  const shown = () => page.evaluate(() => [...document.querySelectorAll('#setTasks .pn-row')].filter(r => r.getClientRects().length).map(r => r.querySelector('b').textContent));
  const search = () => page.$eval('#setTasks .list-search input', i => i.value);
  await page.fill('#setTasks .list-search input', 'report');
  const reports = ['Report 1', 'Report 3', 'Report 5', 'Report 7', 'Report 9', 'Report 11'];
  assert.deepEqual(await shown(), reports);
  // Pause: the list is drawn anew with the same search.
  await menu('task-n3', 'Pause'); await toast(/^Task paused$/);
  await seen('Paused', () => /Paused$/.test(document.getElementById('taskOpts-task-n3').closest('.pn-row').querySelector('.pn-col').textContent));
  assert.equal(await search(), 'report'); assert.deepEqual(await shown(), reports);
  await focusOn('taskOpts-task-n3');
  // Delete: the focus goes to the next row that the search shows (Report 5), not to the hidden News 4.
  await menu('task-n3', 'Delete'); await question(); await page.click('#cfYes'); await toast(/^Task deleted$/);
  await seen('the row to go', () => !document.getElementById('taskOpts-task-n3'));
  assert.equal(await search(), 'report'); assert.deepEqual(await shown(), reports.filter(n => n !== 'Report 3'));
  await focusOn('taskOpts-task-n5');
  // Typing in the search while the list is drawn anew (a run that ended): the focus and the caret stay in it.
  await page.click('#setTasks .list-search input'); await page.keyboard.press('End'); await page.keyboard.type(' 1');
  await page.evaluate(() => { document.querySelector('#setTasks .list-search input').dataset.mark = 'before'; });
  await page.evaluate(() => window.__sl.refreshPart('setTasks'));
  await seen('the list drawn anew', () => { const i = document.querySelector('#setTasks .list-search input'); return !!i && !i.dataset.mark; });
  assert.deepEqual(await page.evaluate(() => { const a = document.activeElement; return [a.matches('#setTasks .list-search input'), a.value, a.selectionStart]; }), [true, 'report 1', 8]);
  await page.keyboard.type('1');
  assert.deepEqual(await shown(), ['Report 11']);
});

/* ================= the model, the history of runs and the mark ================= */

// What the picker of the editor lists and picks: [value, label] each, and the value picked.
const picker = () => page.evaluate(() => { const s = document.getElementById('ed-model'); return { options: [...s.options].map(o => [o.value, o.textContent]), value: s.value }; });
// The models a chat of this device offers for these services, as the editor should list them.
const offered = pids => page.evaluate(async list => {
  const { modelList } = await import('/app/chat/models.js'), { PROVIDERS } = await import('/app/core/providers.js');
  return list.flatMap(p => modelList(p).map(m => [`${p}::${m.id}`, `${m.name} · ${PROVIDERS[p].name}`]));
}, pids);
// A key added for one test is taken away again, so that the tests after it see the device as before.
async function withKey(p, model, fn) {
  await ui.use(p, model); await ui.use('anthropic', 'claude-haiku-5-5');
  try { await fn(); } finally {
    await page.evaluate(p => { delete window.__sl.S.keys[p]; window.__sl.saveSettings(); }, p);
    await ui.use('anthropic', 'claude-haiku-5-5');
  }
}

test('the editor offers the models of the services the server can ask, and a run uses the one picked', async () => {
  await withKey('openai', 'gpt-6-sol', async () => {
    await list([]);
    await page.click('#taskNew'); await page.waitForSelector('#editor[open]');
    // Claude, then OpenAI, as the model menu of a chat lists them; no DeepSeek, which has no key here; today's model first picked.
    const want = await offered(['anthropic', 'openai']), got = await picker();
    assert.ok(want.some(([v]) => v.startsWith('openai::')) && want.some(([v]) => v.startsWith('anthropic::')), JSON.stringify(want));
    assert.deepEqual(got, { options: want, value: 'anthropic::claude-haiku-5-5' });
    assert.equal(await page.textContent('#edf-model .help'), 'Scheduled tasks can use Claude, OpenAI and DeepSeek.');
    await page.click('#edCancel'); await closed();
    // Under the privacy mask, the line under what the task should do names the service of the model picked.
    await page.evaluate(() => { window.__sl.S.mask.on = true; });
    try {
      await page.click('#taskNew'); await page.waitForSelector('#editor[open]');
      const help = () => page.textContent('#edf-prompt .help');
      assert.match(await help(), /sends it to Anthropic as you write it/);
      await page.selectOption('#ed-model', 'openai::gpt-6-sol');
      assert.match(await help(), /sends it to OpenAI as you write it/);
      assert.equal(await summary(), 'Runs every weekday at 07:30 with gpt-6-sol, with web search. The result goes to the chat of this task.');
      await page.fill('#ed-title', 'By OpenAI'); await page.fill('#ed-prompt', 'say: Answered by OpenAI.');
      await page.click('#edSave'); await closed(); await toast(/^Task saved$/);
    } finally { await page.evaluate(() => { window.__sl.S.mask.on = false; }); }
    const t = (await tasks()).find(x => x.title === 'By OpenAI');
    assert.deepEqual([t.provider, t.model], ['openai', 'gpt-6-sol']);
    // The server asks OpenAI with the key of this person, once that key is there.
    await until(async () => { const s = await probe.settingsOnServer(app); return s && s.keys && s.keys.openai; }, 'the key on the server');
    await list();
    await seen('the row', id => !!document.getElementById('taskRun-' + id), t.id);
    await page.click('#taskRun-' + t.id);
    await toast(/^Done\. The result is in the chat of the task\.$/);
    assert.ok(app.model.requests.some(r => r.provider === 'openai' && r.body.model === 'gpt-6-sol' && r.said === 'say: Answered by OpenAI.'), 'OpenAI was asked, with the model picked');
    const reply = await until(() => page.evaluate(id => { const c = window.__sl.chats.find(x => x.id === id), m = c && c.messages.filter(x => x.role === 'assistant').pop(); return m && { provider: m.provider, model: m.model }; }, t.chatId), 'the answer in the chat');
    assert.deepEqual(reply, { provider: 'openai', model: 'gpt-6-sol' });
  });
});

test('a model that is no longer offered stays in the editor, named so, and a Save leaves it as it is', async () => {
  await list([]);
  // Written by the server as it was: a model the service does not list any more, and a service this device has no key for.
  keep([task('task-gone', 'Gone model', { model: 'claude-gone-1', nextRun: Date.now() + 864e5 }), task('task-nokey', 'No key here', { provider: 'openai', model: 'gpt-6-sol', nextRun: Date.now() + 864e5 })]);
  await list();
  await seen('the rows', () => document.querySelectorAll('#setTasks .pn-row').length === 2);
  await menu('task-gone', 'Edit'); await page.waitForSelector('#editor[open]');
  let got = await picker();
  assert.deepEqual([got.options[0], got.value], [['anthropic::claude-gone-1', 'claude-gone-1 · Anthropic (not offered any more)'], 'anthropic::claude-gone-1']);
  assert.deepEqual(got.options.slice(1), await offered(['anthropic']));
  assert.equal(await summary(), 'Runs every day at 08:00 with claude-gone-1, with web search. The result goes to the chat of this task.');
  await page.fill('#ed-title', 'Gone model, renamed'); await page.click('#edSave'); await closed(); await toast(/^Task saved$/);
  let t = (await tasks()).find(x => x.id === 'task-gone');
  assert.deepEqual([t.title, t.provider, t.model], ['Gone model, renamed', 'anthropic', 'claude-gone-1']);      // no other model in its place

  await menu('task-nokey', 'Edit'); await page.waitForSelector('#editor[open]');
  got = await picker();
  assert.deepEqual([got.options[0], got.value], [['openai::gpt-6-sol', 'gpt-6-sol · OpenAI (no key saved)'], 'openai::gpt-6-sol']);
  await page.fill('#ed-time', '09:15'); await page.click('#edSave'); await closed(); await toast(/^Task saved$/);
  t = (await tasks()).find(x => x.id === 'task-nokey');
  assert.deepEqual([t.time, t.provider, t.model], ['09:15', 'openai', 'gpt-6-sol']);
});

test('a service that cannot search the web has no web switch, and the summary says so', async () => {
  await withKey('deepseek', 'deepseek-flash', async () => {
    await list([]);
    await page.click('#taskNew'); await page.waitForSelector('#editor[open]');
    const ds = (await picker()).options.find(([v]) => v === 'deepseek::deepseek-flash');
    assert.ok(ds, 'DeepSeek is offered once it has a key');
    const name = ds[1].replace(/ · DeepSeek$/, '');
    await page.selectOption('#ed-model', 'deepseek::deepseek-flash');
    assert.equal(await page.isVisible('#edf-web'), false);
    assert.equal(await summary(), `Runs every weekday at 07:30 with ${name}. DeepSeek cannot search the web. The result goes to the chat of this task.`);
    await page.selectOption('#ed-model', 'anthropic::claude-haiku-5-5');      // Claude can: the switch is back
    assert.equal(await page.isVisible('#edf-web'), true);
    assert.equal(await summary(), 'Runs every weekday at 07:30 with Claude Haiku 5.5, with web search. The result goes to the chat of this task.');
    await page.selectOption('#ed-model', 'deepseek::deepseek-flash');
    await page.fill('#ed-title', 'By DeepSeek'); await page.fill('#ed-prompt', 'say: Answered by DeepSeek.');
    await page.click('#edSave'); await closed(); await toast(/^Task saved$/);
    const t = (await tasks()).find(x => x.title === 'By DeepSeek');
    assert.deepEqual([t.provider, t.model], ['deepseek', 'deepseek-flash']);
    await seen('the row', id => !!document.getElementById('taskOpts-' + id), t.id);
    assert.equal((await rows()).find(r => r.name === 'By DeepSeek').lines[0], `Every weekday at 07:30 · ${name}`);      // no 'web search': it cannot
  });
});

test('Run history lists the runs, the newest first, and a failed last run marks Scheduled tasks in the rail', async () => {
  await list([task('task-hist', 'Flaky check', { prompt: 'fail: 401 Bad key.', web: false })]);
  const tab = () => page.evaluate(() => { const b = document.getElementById('tab-tasks'), dot = b.querySelector('.tab-mark');
    return { label: b.getAttribute('aria-label'), dot: !!dot, inName: !!dot && !!dot.closest('.set-tab-name'), hidden: dot ? dot.getAttribute('aria-hidden') : null, title: dot ? dot.title : null }; });
  assert.deepEqual(await tab(), { label: 'Scheduled tasks', dot: false, inName: false, hidden: null, title: null });
  assert.deepEqual(await menu('task-hist'), ['Open chat', 'Pause', 'Edit', '!Delete']);      // before it ran: no history
  await page.click('#taskRun-task-hist'); await toast(/^The task failed: Bad key\.$/);
  const marked = { label: 'Scheduled tasks, the last run of a task failed', dot: true, inName: true, hidden: 'true', title: 'the last run of a task failed' };
  await seen('the mark', () => !!document.querySelector('#tab-tasks .tab-mark'));
  assert.deepEqual(await tab(), marked);
  assert.deepEqual(await menu('task-hist'), ['Open chat', 'Run history', 'Pause', 'Edit', '!Delete']);
  await menu('task-hist', 'Run history');
  await page.waitForSelector('#panel[open]');
  const panel = () => page.evaluate(() => ({ title: document.getElementById('pnTitle').textContent, note: document.querySelector('#pnBody p').textContent,
    lines: [...document.querySelectorAll('#pnBody li')].map(li => [li.textContent, li.className]) }));
  let p = await panel();
  assert.deepEqual([p.title, p.note, p.lines.length], ['Runs of “Flaky check”', 'The last ten runs, the newest first. What was asked and answered is in the chat of the task.', 1]);
  assert.match(p.lines[0][0], /^Today at \d\d:\d\d · .* · failed: .*Bad key.* · by hand$/); assert.equal(p.lines[0][1], 'task-bad');
  await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.getElementById('panel').open);
  // Another page and back: the mark stays.
  await page.click('#tab-general'); await page.click('#tab-tasks'); await page.waitForSelector('#taskOpts-task-hist');
  assert.deepEqual(await tab(), marked);

  // On a phone the list of pages shows the mark, and each of its rows is as high as before.
  const phone = await open(app, { viewport: { width: 390, height: 844 }, context: { ...CLOCK, hasTouch: true, isMobile: true } });
  try {
    await phone.sl(() => window.__sl.openTasks());
    await phone.page.waitForSelector('#setTasks .pn-row');
    await phone.page.click('#setBack');
    await phone.page.waitForFunction(() => !!document.querySelector('#tab-tasks .tab-mark') && document.getElementById('settings').classList.contains('is-index'));
    const look = await phone.page.evaluate(() => {
      const box = n => n.getBoundingClientRect(), b = document.getElementById('tab-tasks'), name = b.querySelector('.set-tab-name'), dot = b.querySelector('.tab-mark');
      return { label: b.getAttribute('aria-label'), shown: dot.getClientRects().length > 0, onName: box(dot).top >= box(name).top - 1 && box(dot).bottom <= box(name).bottom + 1,
        high: Math.round(box(b).height) === Math.round(box(document.getElementById('tab-computer')).height) };
    });
    assert.deepEqual(look, { label: 'Scheduled tasks, the last run of a task failed', shown: true, onName: true, high: true });
  } finally { await phone.close(); }

  // Put right and run again: the mark goes, and the history has both runs, the newest first.
  await menu('task-hist', 'Edit'); await page.waitForSelector('#editor[open]');
  await page.fill('#ed-prompt', 'say: Fine now.'); await page.click('#edSave'); await closed(); await toast(/^Task saved$/);
  await page.click('#taskRun-task-hist'); await toast(/^Done\. The result is in the chat of the task\.$/);
  await seen('the mark to go', () => !document.querySelector('#tab-tasks .tab-mark'));
  assert.deepEqual(await tab(), { label: 'Scheduled tasks', dot: false, inName: false, hidden: null, title: null });
  await seen('Run now again', () => { const b = document.getElementById('taskRun-task-hist'); return !!b && !b.hasAttribute('aria-disabled'); });
  await menu('task-hist', 'Run history'); await page.waitForSelector('#panel[open]');
  p = await panel();
  assert.equal(p.lines.length, 2);
  assert.match(p.lines[0][0], /^Today at \d\d:\d\d · .* · (no tokens counted|[\d,]+ tokens in, [\d,]+ out) · done · by hand$/); assert.equal(p.lines[0][1], '');
  assert.match(p.lines[1][0], /· failed: .*Bad key.* · by hand$/); assert.equal(p.lines[1][1], 'task-bad');
  await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.getElementById('panel').open);
});

// A run that fails while the service is busy (429, a 5xx, a time-out, no connection) is asked once more five minutes
// later by the server (api/lib/tasks.js). The scheduler of this server is off, so the retry is planned and shown here but
// never asked. Until it has been asked the task waits, so Scheduled tasks gets no mark in the rail.
const tabMark = () => page.evaluate(() => { const b = document.getElementById('tab-tasks'); return { label: b.getAttribute('aria-label'), dot: !!b.querySelector('.tab-mark') }; });
const hhmm = ms => page.evaluate(ms => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), ms);

test('a run that fails for a moment says when it tries again, and Scheduled tasks is not marked meanwhile', async () => {
  await list([task('task-busy', 'Busy check', { prompt: 'fail: 529 Overloaded.', web: false })]);
  await page.click('#taskRun-task-busy');
  await toast(/^The task failed: Overloaded\. It tries again (today|tomorrow) at \d\d:\d\d\.$/);
  const [t] = await tasks();
  const gap = t.retryAt - t.runs[0].at;
  assert.ok(gap >= 300000 && gap < 330000, `five minutes after the run, not ${gap} ms`);
  const when = await hhmm(t.retryAt);
  assert.match(await page.textContent('#toast'), new RegExp(`It tries again (today|tomorrow) at ${when}\\.$`));
  await seen('the line of the last run', () => /Tries again/.test((document.querySelector('#setTasks .pn-row .task-bad') || {}).textContent || ''));
  const [r] = await rows();
  assert.match(r.bad[0], /^Last run failed, today at \d\d:\d\d: Overloaded\. Tries again (today|tomorrow) at \d\d:\d\d\.$/);
  assert.ok(r.bad[0].endsWith(`at ${when}.`), r.bad[0]);
  await sleep(500);                                   // the mark is painted after the list is drawn
  assert.deepEqual(await tabMark(), { label: 'Scheduled tasks', dot: false });
  await seen('Run now again', () => { const b = document.getElementById('taskRun-task-busy'); return !!b && !b.hasAttribute('aria-disabled'); });
  await menu('task-busy', 'Run history'); await page.waitForSelector('#panel[open]');
  const lines = await page.$$eval('#pnBody li', ls => ls.map(li => li.textContent));
  assert.equal(lines.length, 1); assert.ok(lines[0].endsWith('· failed: Overloaded. · by hand'), lines[0]);
  await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.getElementById('panel').open);
});

test('a planned retry that is seeded shows in the row', async () => {
  // As the server leaves it: a run by hand a minute ago failed on a busy service, without a full stop, and is asked again in an hour.
  const at = Date.now() - 60000, retryAt = at + 3600e3;
  keep([task('task-later', 'Later check', { web: false, nextRun: Date.now() + 86400e3, lastRun: at, lastResult: 'error: The model is busy', retryAt, retryOf: at,
    runs: [{ at, took: 1200, in: 0, out: 0, error: 'The model is busy', hand: true }] })]);
  await list();
  await seen('the row', () => !!document.querySelector('#setTasks .pn-row .task-bad'));
  // A minute before midnight on the page's clock was yesterday (the test below).
  const [r] = await rows(), when = await hhmm(retryAt);
  assert.match(r.bad[0], new RegExp(`^Last run failed, (today|yesterday) at \\d\\d:\\d\\d: The model is busy\\. Tries again (today|tomorrow) at ${when}\\.$`));
  await sleep(500);
  assert.deepEqual(await tabMark(), { label: 'Scheduled tasks', dot: false });
  assert.deepEqual(await menu('task-later'), ['Open chat', 'Run history', 'Pause', 'Edit', '!Delete']);
});

// The same seed on a device whose clock stands 30 seconds past midnight in Brussels: the run of a minute ago was then
// yesterday's, and its retry an hour later is today's. The midnight nearest to now, so that the page's clock stays
// within half a day of the server's.
test('a planned retry seeded just after midnight says the run was yesterday and the retry today', async () => {
  const z = zoned(Date.now(), TZ), today = fromZoned(z.y, z.mo, z.d, 0, 0, TZ), next = fromZoned(z.y, z.mo, z.d + 1, 0, 0, TZ);
  const midnight = Date.now() - today < next - Date.now() ? today : next;
  const late = await open(app, { context: CLOCK }), p = late.page;
  try {
    // The run at 23:59:30, a minute before the clock of the page, however long the page takes to load.
    await p.clock.install({ time: midnight + 30000 }); await late.reload();
    const at = midnight - 30000, retryAt = at + 3600e3;
    keep([task('task-later', 'Later check', { web: false, nextRun: midnight + 86400e3, lastRun: at, lastResult: 'error: The model is busy', retryAt, retryOf: at,
      runs: [{ at, took: 1200, in: 0, out: 0, error: 'The model is busy', hand: true }] })]);
    await late.sl(() => window.__sl.openTasks());
    await p.waitForSelector('#setTasks .pn-row .task-bad');
    assert.equal(await p.textContent('#setTasks .pn-row .task-bad'), 'Last run failed, yesterday at 23:59: The model is busy. Tries again today at 00:59.');
    assert.deepEqual(late.errors, []);
  } finally { await late.close(); }
});

// A moment of another year more than a day away says its year, in the row and in Run history: a run of 400 days ago is
// in a year before this one, and without the year 'Mon 30 Mar' reads as a day of the coming week. Seen failing before
// the cure: 'Last run: done, Mon 30 Mar at 09:00' on 27 March 2027 (the finder's probe; 30 March 2027 is a Tuesday).
test('a last run of another year names its year, in the row and in Run history', async () => {
  const at = Date.now() - 400 * 864e5;
  keep([task('task-old', 'Old weekly', { web: false, nextRun: Date.now() + 86400e3, lastRun: at, lastResult: 'ok', runs: [{ at, took: 3000, in: 10, out: 10 }] })]);
  await list();
  await seen('the row', () => !!document.querySelector('#taskOpts-task-old'));
  const day = await page.evaluate(ms => { const d = new Date(ms); return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} ${d.getDate()} ${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[d.getMonth()]} ${d.getFullYear()}`; }, at);
  const when = await hhmm(at), [r] = await rows();
  assert.equal(r.lines[1], `Last run: done, ${day} at ${when}`);
  await menu('task-old', 'Run history'); await page.waitForSelector('#panel[open]');
  const lines = await page.$$eval('#pnBody li', ls => ls.map(li => li.textContent));
  assert.equal(lines.length, 1); assert.ok(lines[0].startsWith(`${day} at ${when} · `), lines[0]);
  await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.getElementById('panel').open);
});

// The round of the scheduler, or its retry, may be asking a task when Run now is pressed: the server then answers that
// it started, writes nothing, and the run that is going on says how it ended (api/lib/tasks.js). GET /tasks shows that
// run by its mark (running) until then.
const toastNow = () => page.evaluate(() => { const t = document.getElementById('toast'); return t.classList.contains('is-on') ? t.textContent : ''; });

// On purpose: the server sends the mark of a run only while it runs the task itself (GET /tasks leaves out one that no run
// of the server has), so the run that goes on is a real one, held at the door, and not a mark written on the disk.
test('Run now while the server runs the task already waits for that run, and then says how it went', async () => {
  const before = Date.now() - 86400e3, plan = { web: false, nextRun: Date.now() + 86400e3 };
  await list([task('task-inflight', 'In flight', { ...plan, prompt: 'say: Landed after the wait.' })]);
  door.shut();
  try {
    await api('POST', '/tasks/task-inflight/run', {});                      // another device pressed Run now: the server asks the model
    await until(() => door.waiting.length === 1, 'the request of the task for the model');
    // As the round of the scheduler leaves its own run: the list keeps the result of before while the run goes on.
    keep(kept().map(t => ({ ...t, lastRun: before, lastResult: 'error: Bad key.' })));
    assert.ok((await tasks())[0].running, 'the server shows the mark of its run');
    await list();
    await page.waitForSelector('#taskRun-task-inflight');
    await page.click('#taskRun-task-inflight');                          // the server answers that it started, and writes nothing
    await sleep(2500);                                  // the page has asked for the list twice by now
    assert.doesNotMatch(await toastNow(), /failed|Done|Still running/, 'the run of before is not how this run went');
    assert.equal(await page.getAttribute('#taskRun-task-inflight', 'aria-disabled'), 'true');
  } finally { door.open(); }                            // the run ends well
  await toast(/^Done\. The result is in the chat of the task\.$/);
  await seen('Run now again', () => { const b = document.getElementById('taskRun-task-inflight'); return !!b && !b.hasAttribute('aria-disabled'); });
  assert.equal(app.model.requests.filter(r => /Landed after the wait\./.test(r.said || '')).length, 1, 'asked once');
});

// On purpose: the mark of the second try is that of a run the server is asking (held at the door), as GET /tasks shows a
// mark only then; what the first try left (its failure, its line in the history) is written on the disk as it would be.
test('while the server asks a run once more, the row says it tries again now, and Scheduled tasks is not marked', async () => {
  const plan = { web: false, nextRun: Date.now() + 86400e3 };
  await list([task('task-retrying', 'Retrying', { ...plan, prompt: 'say: Second try.' })]);
  let at;
  door.shut();
  try {
    await api('POST', '/tasks/task-retrying/run', {});
    await until(() => door.waiting.length === 1, 'the request of the task for the model');
    // As GET /tasks gives it while the retry is asked: the planned moment is gone, and the mark of the run going on has its second try.
    keep(kept().map(t => { at = t.running.at; return { ...t, lastRun: at, lastResult: 'error: Overloaded.', running: { ...t.running, tries: 2 }, runs: [{ at, took: 900, in: 0, out: 0, error: 'Overloaded.', hand: true }] }; }));
    await list();
    await seen('the row', () => !!document.querySelector('#setTasks .pn-row .task-bad'));
    assert.match((await rows())[0].bad[0], /^Last run failed, (today|yesterday) at \d\d:\d\d: Overloaded\. Tries again now…$/);
    await sleep(500);                                   // the mark is painted after the list is drawn
    assert.deepEqual(await tabMark(), { label: 'Scheduled tasks', dot: false });
  } finally { door.open(); }
  await until(async () => { const [t] = await tasks(); return !t.running && t.lastResult === 'ok'; }, 'the run to end');
  // The second try failed as well: now the last run failed for good, and the rail says so.
  keep([task('task-retrying', 'Retrying', { ...plan, lastRun: at, lastResult: 'error: Overloaded.', runs: [{ at, took: 1200, in: 0, out: 0, error: 'Overloaded.', tries: 2 }] })]);
  await page.click('#tab-general'); await list();
  await seen('the mark', () => !!document.querySelector('#tab-tasks .tab-mark'));
  assert.match((await rows())[0].bad[0], /^Last run failed, (today|yesterday) at \d\d:\d\d: Overloaded\.$/);
});

// The failures above that the tests made themselves are the only messages allowed: a server that answers 503, and a
// save whose answer was lost on the way back.
test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource: (the server responded with a status of 503|net::ERR_FAILED)/.test(e)), []);
});

// IMPROVE3: the list of tasks keeps the floor of sync on the server (api/lib/tasks.js): a save it has no room for is
// refused with 507 { error: 'disk' }, and every save of the list says that the server is full, not that trying again
// helps; the editor keeps what was typed.
test('a save of the list the server has no room for says so, and the editor keeps what was typed', async () => {
  const NO_ROOM = 'The Sleutel server has no room left, so this was not saved. Whoever runs the server can free some space on its disk.';
  await list([task('task-full', 'Full disk')]);
  const full = r => (r.request().method() === 'PUT' ? r.fulfill({ status: 507, contentType: 'application/json', body: '{"error":"disk"}' }) : r.fallback());
  await page.route(TASKS, full);
  try {
    await page.click('#taskNew'); await page.waitForSelector('#editor[open]');
    await page.fill('#ed-title', 'No room'); await page.fill('#ed-prompt', 'say: no room');
    await page.click('#edSave');
    await seen('the refused save', t => document.querySelector('#edBody [role=alert]').textContent === t, NO_ROOM);
    assert.deepEqual(await page.evaluate(() => [document.getElementById('editor').open, document.getElementById('ed-title').value, document.getElementById('ed-prompt').value]), [true, 'No room', 'say: no room']);
    await page.click('#edCancel');                                          // what was typed: it asks first
    assert.equal((await question()).title, 'Discard your changes?'); await page.click('#cfYes'); await closed();
    await menu('task-full', 'Pause'); await toast(new RegExp('^' + NO_ROOM.replace(/[.]/g, '\\.') + '$'));
    // The Delete says the same words, while those of the Pause still show (for 5.2 s): they go first, so that the test
    // waits for the answer of the Delete itself. Otherwise its list could reach the server once the 507 is gone, and
    // delete the tasks the next test put there.
    await page.evaluate(() => { const t = document.getElementById('toast'); t.classList.remove('is-on'); t.textContent = ''; });
    await menu('task-full', 'Delete'); await question(); await page.click('#cfYes');
    await toast(new RegExp('^' + NO_ROOM.replace(/[.]/g, '\\.') + '$'));
  } finally { await page.unroute(TASKS, full); }
  assert.deepEqual((await tasks()).map(t => [t.title, t.enabled]), [['Full disk', true]]);
});

/* ================= IMPROVE3 note 15: Run now and Open chat say what happened (c2, errors-7, errors-8) ================= */

// Once the server answered that the run started, a poll of the list that fails (the network went for a moment) does not
// make it a run that could not start: the run goes on at the server, and the toast says so. Before IMPROVE3 it said
// 'The server could not be reached.'.
test('Run now whose poll of the list fails once the run started says it is still running', async () => {
  await list([task('task-polled', 'Polled', { prompt: 'say: Polled well.', web: false })]);
  door.shut();
  try {
    await page.route(TASKS, r => (r.request().method() === 'GET' ? r.abort() : r.fallback()), { times: 1 });
    await page.click('#taskRun-task-polled');
    await until(() => door.waiting.length === 1, 'the request of the task for the model');
    await toast(/^Still running\. The result will appear in the chat of the task\.$/);
  } finally { door.open(); }
  await until(async () => (await tasks())[0].lastResult === 'ok', 'the run to end at the server');
});

// A task another device deleted: Run now says so, and the list is drawn again without it. Before IMPROVE3 it said 'The
// server could not be reached.' and the row stayed.
test('Run now of a task deleted on another device says so, and its row goes', async () => {
  await list([task('task-gone', 'Gone check', { web: false }), task('task-stays', 'Stays', { web: false })]);
  await api('PUT', '/tasks', { tasks: [task('task-stays', 'Stays', { web: false })] });      // another device deletes it
  await page.click('#taskRun-task-gone');
  await toast(/^This task was deleted on another device\.$/);
  await seen('the row gone', () => !document.getElementById('taskRun-task-gone') && !!document.getElementById('taskRun-task-stays'));
  assert.deepEqual((await rows()).map(r => r.name), ['Stays']);
});

// The press of Run now whose request got no answer: the page cannot tell whether the server had it, so it says so, and
// where the person sees how it went. Offline, nothing left this device, and it says so.
test('Run now whose request got no answer says it is not known whether the task started; offline, that the device is offline', async () => {
  await list([task('task-unknown', 'Unknown', { web: false })]);
  const RUN = /\/api\/tasks\/task-unknown\/run$/;
  await page.route(RUN, r => r.abort('connectionreset'), { times: 1 });
  await page.click('#taskRun-task-unknown');
  await toast(/^The Sleutel server could not be reached, so it is not known whether the task started\. Its row shows the last run once the server answers\.$/);
  await seen('Run now again', () => { const b = document.getElementById('taskRun-task-unknown'); return !!b && !b.hasAttribute('aria-disabled'); });
  await ui.ctx.setOffline(true);
  try {
    await page.click('#taskRun-task-unknown');
    await toast(/^This device is offline\. Try again once it is back online\.$/);
  } finally { await ui.ctx.setOffline(false); }
  await list();                                          // offline, the list could not be drawn again after the press
  await page.route(RUN, r => r.fulfill({ status: 302, headers: { location: 'http://localhost:9/cdn-cgi/access/login' }, body: '' }), { times: 1 });
  await seen('Run now again', () => { const b = document.getElementById('taskRun-task-unknown'); return !!b && !b.hasAttribute('aria-disabled'); });
  await page.click('#taskRun-task-unknown');
  // Settings can be open over a private chat, which a reload ends: sign in again in another tab, as Settings › Computer
  // and Shared links say it (changed on purpose in the IMPROVE3 part 4 fix round: it said to reload the page).
  await toast(/^You are signed out of this site\. Open this site in another tab to sign in again\.$/);
  await page.route(RUN, r => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Server error' }) }), { times: 1 });
  await seen('Run now again', () => { const b = document.getElementById('taskRun-task-unknown'); return !!b && !b.hasAttribute('aria-disabled'); });
  await page.click('#taskRun-task-unknown');
  await toast(/^The task did not start\. The Sleutel server did not answer properly \(error 500\)\. Try again in a moment\.$/);
});

// The chat of a task that ran was deleted: Open chat says so, and where to get it back; a task that never ran keeps its
// words. Before IMPROVE3 it said 'The chat appears after the first run.' of a task that had run.
test('Open chat of a task whose chat was deleted says so and where to restore it; one that never ran keeps its words', async () => {
  await list([task('task-daily', 'Daily notes', { prompt: 'say: Notes of the day.', web: false }), task('task-new', 'Never ran', { web: false })]);
  await page.click('#taskRun-task-daily');
  await toast(/^Done\. The result is in the chat of the task\.$/);
  const id = (await tasks()).find(t => t.id === 'task-daily').chatId;
  await until(() => page.evaluate(i => window.__sl.app.chats.some(c => c.id === i), id), 'the chat of the task here');
  await page.evaluate(() => document.getElementById('settings').close());
  // ⋯ › Delete, as the person does it, and the Undo runs out.
  await page.evaluate(async i => { const m = await import('/app/ui/chat-menu.js'); m.deleteEntry(window.__sl.app.chats.find(c => c.id === i)).run(); }, id);
  await sleep(300);
  if (await page.evaluate(() => document.getElementById('confirm').open)) await page.click('#cfYes');
  await page.evaluate(async () => (await import('/app/ui/toast.js')).endUndo(true));
  await until(() => page.evaluate(i => !window.__sl.app.chats.some(c => c.id === i), id), 'the chat gone here');
  await list();
  await menu('task-daily', 'Open chat');
  await toast(/^The chat of this task was deleted\. Its next run starts it again; until then you can restore it from Settings › Data controls › Deleted chats\.$/);
  await menu('task-new', 'Open chat');
  await toast(/^The chat appears after the first run\.$/);
});

/* ================= IMPROVE3 part 4 fix round: Open chat of a new task, the words of Run now and of the list ================= */

// A task made in the page's own editor gets the id of its chat when it is saved (so that its runs go there), and that
// is no run: Open chat of it before any run says the chat appears after the first run, never that it was deleted.
test('Open chat of a task just made in the editor, before any run, says the chat appears after the first run', async () => {
  await list([]);
  await page.click('#taskNew'); await page.waitForSelector('#editor[open]');
  await page.fill('#ed-title', 'Morning digest'); await page.fill('#ed-prompt', 'say: digest');
  await page.click('#edSave'); await closed(); await toast(/^Task saved$/);
  const t = (await tasks()).find(x => x.title === 'Morning digest');
  assert.ok(t && t.chatId, 'the editor gives it the id of its chat');
  assert.ok(!t.lastResult && !(t.runs && t.runs.length), 'it never ran');
  await menu(t.id, 'Open chat');
  await toast(/^The chat appears after the first run\.$/);
});

// Run now the server has no room for (507): the task did not start, and the words say what whoever runs the server can
// do, without 'this was not saved', which says nothing after a press of Run now.
test('Run now that the server has no room for says the task did not start, and why', async () => {
  await list([task('task-full', 'Full run', { web: false })]);
  const RUN = /\/api\/tasks\/task-full\/run$/;
  await page.route(RUN, r => r.fulfill({ status: 507, contentType: 'application/json', body: JSON.stringify({ error: 'disk' }) }), { times: 1 });
  await page.click('#taskRun-task-full');
  await toast(/^The task did not start: the Sleutel server has no room left\. Whoever runs the server can free some space on its disk\.$/);
});

// The list drawn again after Run now could not be had (this device went offline while the page waited for the run):
// it says why in the words of the rest of the page, and the focus, which was on Run now, goes to its Try again, so that
// a keyboard or a screen reader keeps its place. Try again once the device is back draws the list.
test('a list that could not be drawn again after Run now says why, and the focus goes to its Try again', async () => {
  await list([task('task-away', 'Away check', { prompt: 'say: Away check done.', web: false })]);
  door.shut();
  try {
    await page.click('#taskRun-task-away');
    await until(() => door.waiting.length === 1, 'the request of the task for the model');
    await ui.ctx.setOffline(true);
    await toast(/^Still running\. The result will appear in the chat of the task\.$/);
    await seen('the list that could not be had', () => /The scheduled tasks could not be loaded\. This device is offline\. Try again once it is back online\./.test(document.getElementById('setTasks').textContent));
    await focusOn('taskAgain');
    assert.equal(await page.evaluate(() => document.querySelector('#setTasks .task-note').getAttribute('role')), 'status', 'a reader hears it');
  } finally { await ui.ctx.setOffline(false); door.open(); }
  await until(async () => (await tasks())[0].lastResult === 'ok', 'the run to end at the server');
  await page.click('#taskAgain');
  await seen('the list', () => !!document.getElementById('taskRun-task-away'));
});
