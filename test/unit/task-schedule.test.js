'use strict';
// The schedule of a scheduled task (web/app/features/task-schedule.js), checked without a browser: what the editor
// shows for what the server keeps, what it saves for what it shows, and the schedule in words.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'features', 'task-schedule.js')));
const task = (more = {}) => ({ id: 'task-1', time: '08:00', repeat: 'daily', days: [], tz: 'Europe/Brussels', ...more });

test('formOf: every schedule the editor ever wrote is shown as days ticked and a time, or as every hour or once', async () => {
  const { formOf } = await load();
  const shown = more => { const f = formOf(task(more)); return [f.kind, f.days, f.time, f.sure]; };
  assert.deepStrictEqual(shown({}), ['days', [1, 2, 3, 4, 5, 6, 7], '08:00', true]);
  assert.deepStrictEqual(shown({ repeat: 'weekdays', time: '7:30' }), ['days', [1, 2, 3, 4, 5], '07:30', true]);
  assert.deepStrictEqual(shown({ repeat: 'weekend' }), ['days', [6, 7], '08:00', true]);
  assert.deepStrictEqual(shown({ repeat: 'weekly', days: [5, 1, 3, 3] }), ['days', [1, 3, 5], '08:00', true]);      // as the old editor sorted them, or not
  assert.deepStrictEqual(shown({ repeat: 'hourly', time: '08:20' }), ['hourly', [], '08:20', true]);
  assert.deepStrictEqual(shown({ repeat: 'once', time: '23:59' }), ['once', [], '23:59', true]);
  assert.deepStrictEqual(shown({ days: undefined }), ['days', [1, 2, 3, 4, 5, 6, 7], '08:00', true]);                 // a task stored without its list of days
  assert.deepStrictEqual(formOf(null), { kind: 'days', days: [1, 2, 3, 4, 5], time: '07:30', sure: true, as: '' });     // a new task: weekdays at 07:30, as before
});

test('formOf: a schedule the editor cannot show for certain is not guessed at: "monthly" does not become every Monday', async () => {
  const { formOf } = await load();
  const monthly = formOf(task({ repeat: 'monthly' }));
  assert.deepStrictEqual(monthly, { kind: 'days', days: [], time: '08:00', sure: false, as: '“monthly” at 08:00' });
  const odd = [[{ repeat: 'Every Monday' }, '“Every Monday” at 08:00'], [{ repeat: 'weekly', days: [] }, 'every week at 08:00'], [{ repeat: 'weekly', days: [1.5, 3] }, 'every week on 1.5, Wed at 08:00'],
    [{ repeat: 'weekly', days: ['3'] }, 'every week on "3" at 08:00'], [{ repeat: 'daily', days: [1] }, 'every day on Mon at 08:00'], [{ time: '25:61' }, 'every day at 25:61'],
    [{ time: 'eight' }, 'every day at eight'], [{ repeat: 'once', days: [6] }, 'once on Sat at 08:00'], [{ repeat: 'weekly', days: 'monday' }, 'every week on "monday" at 08:00'], [{ repeat: undefined }, '“” at 08:00'],
    [{ repeat: 'constructor' }, '“constructor” at 08:00']];
  for (const [more, as] of odd) {
    const f = formOf(task(more));
    assert.deepStrictEqual([f.sure, f.days, f.as], [false, [], as], JSON.stringify(more));
  }
  assert.strictEqual(formOf(task({ time: '25:61' })).time, '', 'a time that is no time of day is not put in the time field');
});

test('scheduleOf: the days ticked are saved in the forms the editor has always written, so a task saved again keeps its schedule', async () => {
  const { formOf, scheduleOf } = await load();
  const saved = (days, kind = 'days', time = '08:00') => scheduleOf({ kind, days, time });
  assert.deepStrictEqual(saved([1, 2, 3, 4, 5, 6, 7]), { repeat: 'daily', days: [], time: '08:00' });
  assert.deepStrictEqual(saved([5, 4, 3, 2, 1]), { repeat: 'weekdays', days: [], time: '08:00' });
  assert.deepStrictEqual(saved([7, 6]), { repeat: 'weekend', days: [], time: '08:00' });
  assert.deepStrictEqual(saved([5, 1, 3]), { repeat: 'weekly', days: [1, 3, 5], time: '08:00' });
  assert.deepStrictEqual(saved([1, 2], 'hourly', '08:20'), { repeat: 'hourly', days: [], time: '08:20' });
  assert.deepStrictEqual(saved([3], 'once'), { repeat: 'once', days: [], time: '08:00' });
  assert.deepStrictEqual(saved([]), { repeat: 'weekly', days: [], time: '08:00' });      // nothing ticked: the editor asks for a day before it saves
  // What every form the editor wrote gives when it is shown and saved again: the same schedule.
  for (const more of [{}, { repeat: 'weekdays' }, { repeat: 'weekend' }, { repeat: 'weekly', days: [2, 4] }, { repeat: 'hourly', time: '08:20' }, { repeat: 'once' }]) {
    const t = task(more), f = formOf(t), again = scheduleOf(f, t);
    assert.deepStrictEqual(again, { repeat: t.repeat, days: t.days, time: t.time }, JSON.stringify(more));
  }
});

test('scheduleOf: a schedule that was not sure stays as it was written until days are ticked or another repeat is picked', async () => {
  const { scheduleOf } = await load();
  const t = task({ repeat: 'monthly', days: [1.5] });
  assert.deepStrictEqual(scheduleOf({ kind: 'days', days: [], time: '09:00' }, t), { repeat: 'monthly', days: [1.5], time: '09:00' });
  assert.deepStrictEqual(scheduleOf({ kind: 'days', days: [1] }, t).repeat, 'weekly');
  assert.deepStrictEqual(scheduleOf({ kind: 'hourly', days: [], time: '09:15' }, t), { repeat: 'hourly', days: [], time: '09:15' });
  assert.deepStrictEqual(scheduleOf({ kind: 'days', days: [], time: '09:00' }, task()), { repeat: 'weekly', days: [], time: '09:00' }, 'a sure schedule with nothing ticked is not kept: the editor asks for a day');
});

test('scheduleText: the schedule in words, as the list shows it; one that cannot be shown for certain as it was written', async () => {
  const { scheduleText } = await load();
  assert.deepStrictEqual([{}, { repeat: 'weekdays', time: '7:30' }, { repeat: 'weekend' }, { repeat: 'weekly', days: [5, 1] }, { repeat: 'hourly', time: '08:20' }, { repeat: 'once' }, { repeat: 'monthly' }].map(m => scheduleText(task(m))),
    ['every day at 08:00', 'on weekdays at 7:30', 'in the weekend at 08:00', 'on Mon, Fri at 08:00', 'every hour at :20', 'once at 08:00', '“monthly” at 08:00']);
});
