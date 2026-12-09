'use strict';
// The parts the Settings pages are built from (web/app/ui/controls.js), each tried on its own in a page of the test
// stack: their roles and names, their keys, and what a control tells its onChange. Nothing in the app draws them yet,
// so the test imports the module in the page and draws the parts into a box of its own, over the page.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui, page, box;
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page; box = page.locator('#partsBox');
  await page.evaluate(async () => {
    window.parts = await import('/app/ui/controls.js');
    // The question the page asks before a destructive step, which a menu line opens.
    window.confirmDialog = (await import('/app/ui/toast.js')).confirmDialog;
    // A fresh box over the page for the parts of one test, under the menus, which open above it. told keeps what the
    // parts told the test (onChange, run).
    window.partsBox = () => {
      let b = document.getElementById('partsBox');
      if (!b) { b = document.createElement('div'); b.id = 'partsBox'; b.style.cssText = 'position:fixed;inset:0;z-index:45;overflow:auto;padding:24px;background:var(--bg)'; document.body.appendChild(b); }
      b.textContent = ''; window.told = [];
      return b;
    };
  });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const told = () => page.evaluate(() => window.told);
// The name of what has the focus, as a screen reader says it.
const focused = () => page.evaluate(() => { const a = document.activeElement; return a.getAttribute('aria-label') || a.textContent.trim(); });
// What a screen reader says after the name: the texts that aria-describedby points at.
const description = loc => loc.evaluate(e => (e.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean).map(id => document.getElementById(id).textContent.trim()).join(' | '));
// The lines of the open menu; a red one says so.
const menuLines = () => page.$$eval('.menu [role=menuitem]', l => l.map(b => b.textContent.trim() + (b.classList.contains('is-danger') ? ' (red)' : '')));

test('switchEl, selectEl and segEl: roles, labels, keyboard, and one onChange per change', async () => {
  await page.evaluate(() => {
    const { switchEl, selectEl, segEl } = window.parts, b = window.partsBox(), told = window.told;
    const dot = colour => { const s = document.createElement('span'); s.className = 'swatch'; s.style.background = colour; return s; };
    const sun = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/></svg>';
    b.append(
      switchEl({ id: 'tLinks', label: 'Read links', onChange: v => told.push(['links', v]) }),
      switchEl({ id: 'tLocked', label: 'Locked', checked: true, disabled: true, onChange: v => told.push(['locked', v]) }),
      selectEl({ id: 'tSpeed', label: 'Reading speed', value: 1, options: [[0.8, 'Slow'], [1, 'Normal'], [1.25, 'A bit faster'], [1.5, 'Fast', true]], onChange: v => told.push(['speed', v]) }),
      segEl({ id: 'tTheme', label: 'Theme', value: 'light', options: [['dark', 'Dark'], ['light', 'Light', sun], ['system', 'System']], onChange: v => told.push(['theme', v]) }),
      segEl({ id: 'tAccent', label: 'Accent colour', value: 'gold', icons: true, options: [['gold', 'Gold', dot('#d2a95a')], ['blue', 'Blue', dot('#7aa7f7')]], onChange: v => told.push(['accent', v]) }));
  });

  // A switch is a native checkbox with the role switch: Space and a click toggle it, a disabled one stays as it is.
  const links = box.getByRole('switch', { name: 'Read links' });
  assert.equal(await links.evaluate(s => `${s.tagName} ${s.type} ${s.className}`), 'INPUT checkbox switch');
  assert.equal(await links.isChecked(), false);
  await links.focus(); await page.keyboard.press('Space');
  assert.equal(await links.isChecked(), true);
  await links.click();
  assert.equal(await links.isChecked(), false);
  const locked = box.getByRole('switch', { name: 'Locked' });
  assert.equal(await locked.isDisabled(), true);
  await locked.click({ force: true });
  assert.equal(await locked.isChecked(), true);

  // A select keeps the values it was given: a number comes back as a number. Its arrows are the browser's own.
  const speed = box.getByRole('combobox', { name: 'Reading speed' });
  assert.equal(await speed.evaluate(s => s.parentElement.className), 'select-wrap');
  assert.deepEqual(await speed.evaluate(s => [...s.options].map(o => [o.value, o.textContent, o.disabled])),
    [['0.8', 'Slow', false], ['1', 'Normal', false], ['1.25', 'A bit faster', false], ['1.5', 'Fast', true]]);
  assert.equal(await speed.inputValue(), '1');
  await speed.focus(); await page.keyboard.press('ArrowDown');
  assert.equal(await speed.inputValue(), '1.25');
  await speed.selectOption('0.8');

  // A segmented control is a radiogroup with one Tab stop at the chosen value; the arrows move and choose at once,
  // go round at the ends, and Home and End go to the first and the last. Choosing the chosen value again tells nothing.
  const theme = box.getByRole('radiogroup', { name: 'Theme' });
  const radios = () => theme.getByRole('radio').evaluateAll(l => l.map(b => `${b.textContent} ${b.getAttribute('aria-checked')} ${b.tabIndex}${b.classList.contains('is-on') ? ' on' : ''}`));
  assert.equal(await theme.getAttribute('class'), 'seg');
  assert.deepEqual(await radios(), ['Dark false -1', 'Light true 0 on', 'System false -1']);
  assert.equal(await theme.getByRole('radio', { name: 'Light' }).evaluate(b => b.querySelector('svg').getAttribute('width')), '16');
  await speed.focus(); await page.keyboard.press('Tab');
  assert.equal(await focused(), 'Light');
  await page.keyboard.press('ArrowRight');
  assert.equal(await focused(), 'System');
  assert.deepEqual(await radios(), ['Dark false -1', 'Light false -1', 'System true 0 on']);
  await page.keyboard.press('ArrowDown'); assert.equal(await focused(), 'Dark');
  await page.keyboard.press('ArrowUp'); assert.equal(await focused(), 'System');
  await page.keyboard.press('Home'); assert.equal(await focused(), 'Dark');
  await page.keyboard.press('End'); assert.equal(await focused(), 'System');
  await page.keyboard.press('Space');
  await theme.getByRole('radio', { name: 'System' }).click();
  await theme.getByRole('radio', { name: 'Light' }).click();

  // Swatches show only their colour; the label names each one, and Tab enters at the chosen one.
  await page.keyboard.press('Tab');
  assert.equal(await focused(), 'Gold');
  const accent = box.getByRole('radiogroup', { name: 'Accent colour' });
  assert.equal(await accent.getAttribute('class'), 'seg is-icons');
  assert.deepEqual(await accent.getByRole('radio').evaluateAll(l => l.map(b => [b.getAttribute('aria-label'), b.title, b.textContent, !!b.querySelector('.swatch')])),
    [['Gold', 'Gold', '', true], ['Blue', 'Blue', '', true]]);
  await page.keyboard.press('ArrowLeft');
  assert.equal(await focused(), 'Blue');

  assert.deepEqual(await told(), [['links', true], ['links', false], ['speed', 1.25], ['speed', 0.8],
    ['theme', 'system'], ['theme', 'dark'], ['theme', 'system'], ['theme', 'dark'], ['theme', 'system'], ['theme', 'light'], ['accent', 'blue']]);
});

test('selectEl: a stored value that is not offered shows no choice, and picking the first option in the open list saves it', async () => {
  // An image model that is no longer offered stays stored, and in use, until the person picks another one.
  await page.evaluate(() => {
    const { selectEl } = window.parts, b = window.partsBox(), told = window.told;
    b.append(selectEl({ id: 'tImage', label: 'Image model', value: 'old-model', options: [['model-a', 'Model A'], ['model-b', 'Model B']],
      onChange: v => told.push(v) }));
  });
  const image = box.getByRole('combobox', { name: 'Image model' });
  assert.deepEqual(await image.evaluate(s => [s.selectedIndex, s.value]), [-1, '']);
  // Alt+ArrowDown opens the list; Home goes to its first line and Enter picks it.
  await image.focus(); await page.keyboard.press('Alt+ArrowDown'); await page.waitForTimeout(300);
  await page.keyboard.press('Home'); await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.told.length > 0);
  assert.deepEqual(await told(), ['model-a']);
  assert.deepEqual(await image.evaluate(s => [s.selectedIndex, s.value]), [0, 'model-a']);
});

test('settingRow ties its name and description to its control', async () => {
  await page.evaluate(() => {
    const { settingRow, switchEl, selectEl, segEl } = window.parts, b = window.partsBox(), told = window.told;
    const titles = switchEl({ id: 'tTitles', checked: true, onChange: v => told.push(['titles', v]) });
    const link = document.createElement('a'); link.href = 'https://example.com/keys'; link.textContent = 'Get a key';
    const keyDesc = document.createElement('span'); keyDesc.append('GPT models, pictures and speech to text. ', link);
    const field = document.createElement('div'); field.className = 'key-field';
    const input = document.createElement('input'); input.type = 'password'; input.className = 'input'; input.id = 'tKey';
    const check = document.createElement('button'); check.type = 'button'; check.className = 'btn btn-small'; check.textContent = 'Check key';
    field.append(input, check);
    const rows = [
      settingRow({ name: 'Name chats automatically', desc: 'One small extra request names each new chat after its first reply.', control: titles }),
      settingRow({ name: 'Show the start of the reply', desc: 'Only while the row above is on.', control: switchEl({ id: 'tWhat' }), sub: titles }),
      settingRow({ name: 'Ask before a command runs', desc: 'Commands of the model on the computer.', status: 'tApproveStatus',
        control: selectEl({ id: 'tApprove', value: 'risky', options: [['never', 'Never'], ['risky', 'Risky only'], ['always', 'Always']] }) }),
      settingRow({ name: 'Theme', desc: 'Dark, light, or the same as your device.', control: segEl({ id: 'tLook', value: 'dark', options: [['dark', 'Dark'], ['light', 'Light']] }) }),
      settingRow({ name: 'Shared links', desc: 'The chats you shared, each with its own link.', control: { label: 'Manage', run: () => told.push(['manage']) } }),
      settingRow({ name: 'Forget everything', desc: 'Deletes all 12 memories, on every device.', control: { label: 'Forget everything', run: () => told.push(['forget']) }, danger: true }),
      settingRow({ name: 'OpenAI API key', desc: keyDesc, control: field, stacked: true, status: true }),
    ];
    b.append(...rows.map(r => r.row));
    window.rowStatus = rows.map(r => r.status && (r.status.id || 'no id'));
  });

  // A switch: the row's name is its label, the line under the name its description.
  const titles = box.getByRole('switch', { name: 'Name chats automatically' });
  assert.equal(await titles.getAttribute('id'), 'tTitles');
  assert.equal(await description(titles), 'One small extra request names each new chat after its first reply.');
  assert.deepEqual(await page.$eval('[data-row="tTitles"]', r => [r.className, r.querySelector('.set-row-name').tagName, r.querySelector('.set-row-name').htmlFor,
    r.querySelector('.set-row-name').id, r.querySelector('.set-row-desc').id, [...r.children].map(c => c.className)]),
  ['set-row', 'LABEL', 'tTitles', 'tTitles-n', 'tTitles-d', ['set-row-text', 'set-row-ctl']]);

  // A click on the name toggles the switch; the nested row follows it: dimmed and off while it is off.
  const sub = page.locator('[data-row="tWhat"]'), what = box.getByRole('switch', { name: 'Show the start of the reply' });
  assert.equal(await sub.getAttribute('class'), 'set-row is-sub');
  await page.click('#partsBox label[for="tTitles"]');
  assert.equal(await titles.isChecked(), false);
  assert.equal(await sub.getAttribute('class'), 'set-row is-sub is-off');
  assert.equal(await what.isDisabled(), true);
  await titles.check();
  assert.equal(await sub.getAttribute('class'), 'set-row is-sub');
  assert.equal(await what.isDisabled(), false);

  // A select and a group of choices are named by the row through aria-labelledby; a row that saves has a status line.
  const approve = box.getByRole('combobox', { name: 'Ask before a command runs' });
  assert.equal(await approve.getAttribute('aria-labelledby'), 'tApprove-n');
  assert.equal(await description(approve), 'Commands of the model on the computer.');
  assert.deepEqual(await page.$eval('[data-row="tApprove"] > .key-status', s => [s.id, s.getAttribute('role'), s.textContent, s === s.parentElement.lastElementChild]),
    ['tApproveStatus', 'status', '', true]);
  const look = box.getByRole('radiogroup', { name: 'Theme' });
  assert.equal(await look.getAttribute('aria-labelledby'), 'tLook-n');
  assert.equal(await page.$eval('[data-row="tLook"] .set-row-name', n => n.tagName), 'SPAN');
  assert.equal(await description(look), 'Dark, light, or the same as your device.');

  // A button keeps its verb as its name, and its row describes it; a destructive row's button is red.
  const manage = box.getByRole('button', { name: 'Manage' });
  assert.equal(await manage.getAttribute('class'), 'btn btn-small');
  assert.equal(await description(manage), 'Shared links | The chats you shared, each with its own link.');
  await manage.click();
  assert.equal(await box.getByRole('button', { name: 'Forget everything' }).getAttribute('class'), 'btn btn-small btn-danger');

  // A wide field stands under its text. The name labels the field; the link in the line stays a link of its own.
  const key = box.getByLabel('OpenAI API key', { exact: true });
  assert.equal(await key.getAttribute('id'), 'tKey');
  assert.equal(await description(key), 'GPT models, pictures and speech to text. Get a key');
  assert.equal(await box.getByRole('link', { name: 'Get a key' }).count(), 1);
  assert.equal(await box.getByRole('button', { name: 'Check key' }).count(), 1);
  assert.equal(await page.$eval('[data-row="tKey"]', r => r.className), 'set-row is-stacked');

  assert.deepEqual(await page.evaluate(() => window.rowStatus), [null, null, 'tApproveStatus', null, null, null, 'no id']);
  assert.deepEqual(await told(), [['titles', false], ['titles', true], ['manage']]);
});

test('settingSection and sectionHead: the count and the action of a section', async () => {
  await page.evaluate(() => {
    const { settingSection } = window.parts, b = window.partsBox(), told = window.told;
    const tasks = settingSection({ id: 'tTasks', title: 'Tasks', count: 2, desc: 'Run a prompt on a schedule, on the server.', action: { label: '+ New task', run: () => told.push(['new task']) } });
    const inner = document.createElement('div'); inner.className = 'set-box'; inner.id = 'tTasksBox'; tasks.appendChild(inner);
    const headless = document.createElement('section'); headless.className = 'set-section'; headless.innerHTML = '<div class="set-box" id="tHeadless"></div>';
    b.append(tasks, settingSection({ id: 'tPlain', title: 'Running now' }), headless);
  });
  const head = () => page.$eval('#ss-tTasks', h => ({ text: h.textContent, count: h.querySelector('.set-count') && h.querySelector('.set-count').textContent,
    actions: [...h.closest('.set-section-head').querySelectorAll('.set-action')].map(b => [b.textContent, b.getAttribute('aria-label'), b.getAttribute('aria-haspopup'), b.querySelectorAll('svg').length]) }));
  const sectionHead = code => page.evaluate(code);

  // The heading names the section, with its count; the action stands at the right, drawn with the plus.
  assert.equal(await box.getByRole('region', { name: 'Tasks (2)' }).getAttribute('aria-labelledby'), 'ss-tTasks');
  assert.equal(await box.getByRole('heading', { level: 4, name: 'Tasks (2)' }).count(), 1);
  assert.deepEqual(await head(), { text: 'Tasks (2)', count: '(2)', actions: [['New task', null, null, 1]] });
  assert.equal(await page.$eval('#ss-tTasks', h => h.closest('.set-section-head').querySelector('.set-section-desc').textContent), 'Run a prompt on a schedule, on the server.');
  assert.equal(await box.getByRole('button', { name: 'New task' }).getAttribute('class'), 'btn btn-small set-action');
  await box.getByRole('button', { name: 'New task' }).click();

  // A fill changes the count from inside its box, and leaves the action as it is; null takes the count away.
  assert.equal(await sectionHead(() => window.parts.sectionHead(document.getElementById('tTasksBox'), { count: 3 }).className), 'set-section-head');
  assert.deepEqual(await head(), { text: 'Tasks (3)', count: '(3)', actions: [['New task', null, null, 1]] });
  await sectionHead(() => window.parts.sectionHead(document.getElementById('tTasksBox'), { count: null }));
  assert.deepEqual(await head(), { text: 'Tasks', count: null, actions: [['New task', null, null, 1]] });

  // An action with a menu reads '+ New ▾', says that it opens a menu, and is named by its aria-label.
  await sectionHead(() => {
    const told = window.told, line = label => ({ label, run: () => told.push([label]) });
    window.parts.sectionHead(document.getElementById('tTasksBox'), { count: 0, action: { label: '+ New ▾', ariaLabel: 'New environment', menu: [line('New environment'), line('From a Git repository'), line('Import')] } });
  });
  assert.deepEqual(await head(), { text: 'Tasks (0)', count: '(0)', actions: [['New', 'New environment', 'menu', 2]] });
  const add = box.getByRole('button', { name: 'New environment' });
  assert.equal(await add.getAttribute('aria-expanded'), 'false');
  await add.click();
  assert.deepEqual(await menuLines(), ['New environment', 'From a Git repository', 'Import']);
  assert.equal(await add.getAttribute('aria-expanded'), 'true');
  assert.equal(await page.evaluate(() => !!document.activeElement.closest('.menu')), true);
  await page.getByRole('menuitem', { name: 'Import' }).click();
  assert.equal(await add.getAttribute('aria-expanded'), 'false');

  // null takes the action away. A section without a head, or a box outside a section, has nothing to change.
  await sectionHead(() => window.parts.sectionHead(document.getElementById('tTasksBox'), { action: null }));
  assert.deepEqual(await head(), { text: 'Tasks (0)', count: '(0)', actions: [] });
  assert.deepEqual(await sectionHead(() => [window.parts.sectionHead(document.getElementById('tHeadless'), { count: 4 }), window.parts.sectionHead(document.createElement('div'), { count: 1 }),
    document.getElementById('tHeadless').closest('section').textContent]), [null, null, '']);
  // A section made without a count or an action has neither.
  assert.deepEqual(await page.$eval('#ss-tPlain', h => [h.textContent, h.closest('.set-section-head').querySelectorAll('.set-count, .set-action, .set-section-desc').length, h.closest('section').getAttribute('aria-labelledby')]),
    ['Running now', 0, 'ss-tPlain']);
  assert.deepEqual(await told(), [['new task'], ['Import']]);
});

test('settingList: header row, search from 8 rows with No match for “x”, the empty line, and a row menu named Options for <name>', async () => {
  await page.evaluate(() => {
    const { settingList, settingSection } = window.parts, b = window.partsBox(), told = window.told;
    const names = ['Morning check', 'Weekly report', 'News digest', 'Backup reminder', 'Inbox summary', 'Plant watering', 'Stand-up notes', 'Evening review'];
    const task = (name, i) => ({ key: 'task' + i, name, detail: `Every weekday at 0${i}:00 · Claude Haiku 5.5`, col: i ? `In ${i} hours` : 'Tomorrow 08:00',
      actions: [{ label: 'Run now', run: () => told.push(['run', name]) }],
      menu: [{ label: 'Delete', danger: true, run: () => told.push(['delete', name]) }, { label: 'Open chat', run: () => told.push(['open', name]) }, { label: 'Edit', run: () => told.push(['edit', name]) }] });
    const section = (id, title, list) => { const s = settingSection({ id, title, count: list.rows.length }); s.appendChild(settingList({ id, ...list })); return s; };
    // Rules of the page that set a display win over the hidden attribute: .pn-row{display:flex} today, and a grid for the
    // list in the kit. What the search leaves out has to be out of sight all the same.
    const kit = document.createElement('style');
    kit.textContent = '#partsBox .set-list,#partsBox .set-list .pn-row{display:grid} #partsBox .list-empty,#partsBox .set-list-wrap{display:block}';
    b.append(kit,
      section('tSeven', 'Seven tasks', { columns: ['Task', 'Next run'], rows: names.slice(0, 7).map(task), search: 'Search tasks', empty: 'No scheduled tasks yet.' }),
      section('tEight', 'Eight tasks', { columns: ['Task', 'Next run'], rows: names.map(task), search: 'Search tasks', empty: 'No scheduled tasks yet.' }),
      section('tNone', 'No tasks', { columns: ['Task', 'Next run'], rows: [], search: 'Search tasks', empty: 'No scheduled tasks yet.' }),
      section('tNothing', 'Running now', { columns: ['Session'], rows: [] }),
      section('tLinks', 'Shared links', { columns: ['Chat'], rows: [{ key: 'trip', name: 'Trip plan', detail: 'Shared on 3 May', data: { share: 'abc123' },
        actions: [{ label: 'Copy link', run: () => told.push(['copy']) }, { label: 'Stop sharing', danger: true, run: () => told.push(['stop']) }, { label: 'Open chat', run: () => told.push(['open trip']) }] }] }));
  });

  // The list is a table named by its section, with a header row; the column of the actions is named for screen readers.
  const eight = box.getByRole('table', { name: 'Eight tasks (8)' });
  assert.deepEqual(await eight.getByRole('columnheader').allTextContents(), ['Task', 'Next run', 'Actions']);
  assert.equal(await eight.getByRole('row').count(), 9);
  assert.deepEqual(await eight.getByRole('row').nth(1).getByRole('cell').allTextContents(), ['Morning checkEvery weekday at 00:00 · Claude Haiku 5.5', 'Tomorrow 08:00', 'Run now']);
  assert.equal(await eight.locator('.pn-row[data-key="task0"]').count(), 1);
  assert.equal(await eight.getAttribute('class'), 'set-list');

  // The search shows from 8 rows on. It looks in the name, the detail and the column, and says when nothing matches.
  // What counts is what is on screen; the hidden attribute is set too, because the Settings pages read it.
  assert.equal(await page.$eval('section[aria-labelledby="ss-tSeven"]', s => s.querySelectorAll('.list-search').length), 0);
  const search = box.getByRole('searchbox', { name: 'Search tasks' });
  const rows = 'section[aria-labelledby="ss-tEight"] .pn-row';
  const shown = () => page.$$eval(rows, l => l.filter(r => r.checkVisibility()).map(r => r.querySelector('b').textContent));
  const noMatch = page.locator('section[aria-labelledby="ss-tEight"] .list-empty'), table = page.locator('section[aria-labelledby="ss-tEight"] .set-list');
  assert.equal(await search.getAttribute('placeholder'), 'Search tasks');
  assert.equal((await shown()).length, 8);
  assert.equal(await table.isVisible(), true);
  assert.equal(await noMatch.isVisible(), false);
  await search.fill('zz');
  assert.deepEqual(await shown(), []);
  assert.equal(await table.isVisible(), false);
  assert.equal(await table.evaluate(l => l.hidden), true);
  assert.equal(await noMatch.textContent(), 'No match for “zz”');
  assert.equal(await noMatch.isVisible(), true);
  await search.fill('report');
  assert.deepEqual(await shown(), ['Weekly report']);
  assert.equal(await table.isVisible(), true);
  assert.equal(await noMatch.isVisible(), false);
  assert.equal(await page.$$eval(rows + '[hidden]', l => l.length), 7);
  await search.fill('TOMORROW');
  assert.deepEqual(await shown(), ['Morning check']);
  await search.fill('haiku');
  assert.equal((await shown()).length, 8);
  await search.fill('digest');
  assert.deepEqual(await shown(), ['News digest']);
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
  assert.equal((await shown()).length, 8);
  assert.equal(await page.$$eval(rows + '[hidden]', l => l.length), 0);

  // With nothing in it, the empty line stands in the place of the list, without a search.
  assert.deepEqual(await page.$eval('section[aria-labelledby="ss-tNone"]', s => [s.querySelectorAll('.set-list, .list-search').length, s.querySelector('.list-empty').textContent]),
    [0, 'No scheduled tasks yet.']);
  assert.equal(await page.locator('section[aria-labelledby="ss-tNone"] .list-empty').isVisible(), true);
  // Without rows and without an empty line there is nothing to show: the box holds only a hidden, empty wrapper.
  const nothing = page.locator('section[aria-labelledby="ss-tNothing"] .set-list-wrap');
  assert.deepEqual(await nothing.evaluate(w => [w.hidden, w.checkVisibility(), w.childNodes.length, w.textContent]), [true, false, 0, '']);

  // The ⋯ of a row is named after the row; its destructive lines come last.
  const options = eight.getByRole('button', { name: 'Options for Morning check' });
  assert.equal(await options.getAttribute('aria-haspopup'), 'menu');
  await options.click();
  assert.deepEqual(await menuLines(), ['Open chat', 'Edit', 'Delete (red)']);
  await page.getByRole('menuitem', { name: 'Edit' }).click();

  // Two actions at most stand in a row, the third joins its menu; a list with one column has no column cell.
  const trip = page.locator('#partsBox .pn-row[data-key="trip"]');
  assert.equal(await trip.getAttribute('data-share'), 'abc123');
  assert.deepEqual(await trip.locator('.pn-acts > button').evaluateAll(l => l.map(b => b.getAttribute('aria-label') || `${b.textContent} ${b.className}`)),
    ['Copy link btn btn-small', 'Stop sharing btn btn-small btn-danger', 'Options for Trip plan']);
  assert.deepEqual(await box.getByRole('table', { name: 'Shared links (1)' }).evaluate(t => [t.className, [...t.querySelectorAll('[role=columnheader]')].map(c => c.textContent), t.querySelectorAll('.pn-col').length]),
    ['set-list no-col', ['Chat', 'Actions'], 0]);

  // Shift+F10 on anything in a row opens the row's menu, on its first line.
  await trip.getByRole('button', { name: 'Copy link' }).focus();
  await page.keyboard.press('Shift+F10');
  assert.deepEqual(await menuLines(), ['Open chat']);
  assert.equal(await box.getByRole('button', { name: 'Options for Trip plan' }).getAttribute('aria-expanded'), 'true');
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.menu').count(), 0);
  assert.deepEqual(await told(), [['edit', 'Morning check'], ['open trip']]);
});

test('settingList: an action that goes into ⋯ keeps its name, tooltip and red there, a greyed one stays out, and its run gets the ⋯', async () => {
  const errors = ui.errors.length;
  await page.evaluate(() => {
    const { settingList } = window.parts, b = window.partsBox(), told = window.told;
    // Each run tells which button it got: its own, or the ⋯ it was picked from.
    const act = (label, more) => ({ label, run: btn => told.push([label, btn.getAttribute('aria-label') || btn.textContent]), ...more });
    const greyed = { danger: true, disabled: true, title: 'A task cannot be deleted while it runs' };
    b.append(settingList({ id: 'tActs', columns: ['Task'], rows: [
      { key: 'backup', name: 'Backup', actions: [act('Run now'), act('Edit'), act('Delete', greyed),
        // A run that marks its button busy, as Run now does: picked from ⋯, it marks the ⋯.
        { label: 'Stop', danger: true, title: 'Stop the run of this task', ariaLabel: 'Stop Backup',
          run: btn => { btn.disabled = true; told.push(['Stop', btn.getAttribute('aria-label')]); } }] },
      { key: 'news', name: 'News digest', actions: [act('Run now'), act('Edit'), act('Delete', greyed)] },
      { key: 'plants', name: 'Plant watering', actions: [act('Run now')], menu: [act('Pause', { disabled: true }), act('Delete', greyed)] }] }));
  });
  const row = key => page.locator(`#partsBox .pn-row[data-key="${key}"]`);
  const buttons = key => row(key).locator('.pn-acts > button').evaluateAll(l => l.map(b => b.getAttribute('aria-label') || b.textContent));

  // Two actions stand in the row. Of the other two the greyed one is left out of ⋯, which cannot draw a greyed line; the
  // other keeps its tooltip, its name and its red there.
  assert.deepEqual(await buttons('backup'), ['Run now', 'Edit', 'Options for Backup']);
  const options = row('backup').getByRole('button', { name: 'Options for Backup' });
  await options.click();
  assert.deepEqual(await menuLines(), ['Stop (red)']);
  assert.deepEqual(await page.$eval('.menu [role=menuitem]', b => [b.title, b.getAttribute('aria-label')]), ['Stop the run of this task', 'Stop Backup']);
  // Its run gets the ⋯, the button it was picked from, and disables it as it would its own; the ⋯ keeps its icon.
  await page.getByRole('menuitem', { name: 'Stop Backup' }).click();
  assert.deepEqual(await options.evaluate(b => [b.disabled, !!b.querySelector('svg')]), [true, true]);
  // While the run keeps the ⋯ disabled, Shift+F10 from elsewhere in the row does not open its menu either.
  await row('backup').getByRole('button', { name: 'Run now' }).focus(); await page.keyboard.press('Shift+F10');
  assert.equal(await page.locator('.menu').count(), 0);
  // An action in the row gets its own button.
  await row('backup').getByRole('button', { name: 'Run now' }).click();

  // A row whose only other action is greyed has no ⋯, and neither has a row whose menu lines are all greyed.
  assert.deepEqual(await buttons('news'), ['Run now', 'Edit']);
  assert.deepEqual(await buttons('plants'), ['Run now']);

  assert.deepEqual(await told(), [['Stop', 'Options for Backup'], ['Run now', 'Run now']]);
  assert.deepEqual(ui.errors.slice(errors).filter(e => e.startsWith('PAGE ERROR')), []);
});

test('rowMenu: opened with Enter, Space or Shift+F10, destructive lines last and red, aria-expanded while open', async () => {
  await page.evaluate(() => {
    const { rowMenu } = window.parts, b = window.partsBox(), told = window.told, line = (label, danger) => ({ label, danger, run: () => told.push(label) });
    b.append(rowMenu('Default', [line('Remove', true), line('Terminal'), line('Reset', true), line('Setup log')]));
  });
  const btn = box.getByRole('button', { name: 'Options for Default' });
  assert.deepEqual(await btn.evaluate(b => [b.className, b.title, b.getAttribute('aria-haspopup'), b.getAttribute('aria-expanded'), !!b.querySelector('svg'), b.textContent]),
    ['icon-btn row-menu', 'Options for Default', 'menu', 'false', true, '']);

  // Each key opens the menu on its first line; Esc closes it and gives the focus back to the button.
  for (const key of ['Enter', 'Space', 'Shift+F10', 'ContextMenu']) {
    await btn.focus(); await page.keyboard.press(key);
    assert.deepEqual(await menuLines(), ['Terminal', 'Setup log', 'Remove (red)', 'Reset (red)'], key);
    assert.equal(await btn.getAttribute('aria-expanded'), 'true', key);
    assert.equal(await focused(), 'Terminal', key);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.menu').count(), 0, key);
    assert.equal(await btn.getAttribute('aria-expanded'), 'false', key);
    assert.equal(await focused(), 'Options for Default', key);
  }

  // The destructive lines are drawn in the danger colour of the page, the others not.
  await btn.click();
  const colours = await page.evaluate(() => {
    const probe = document.createElement('span'); probe.style.color = 'var(--danger)'; document.body.appendChild(probe);
    const red = getComputedStyle(probe).color; probe.remove();
    return [...document.querySelectorAll('.menu [role=menuitem]')].map(b => getComputedStyle(b).color === red);
  });
  assert.deepEqual(colours, [false, false, true, true]);
  // A click on the button of the open menu closes it.
  await btn.click();
  assert.equal(await page.locator('.menu').count(), 0);
  assert.equal(await btn.getAttribute('aria-expanded'), 'false');

  // A line is picked with the arrows and Enter, or with a click. The line goes with its menu, and the focus comes back to
  // the button, not to the top of the page.
  await btn.focus(); await page.keyboard.press('Enter'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  assert.equal(await page.locator('.menu').count(), 0);
  assert.equal(await btn.getAttribute('aria-expanded'), 'false');
  assert.equal(await focused(), 'Options for Default');
  await btn.click(); await page.getByRole('menuitem', { name: 'Terminal' }).click();
  assert.equal(await focused(), 'Options for Default');
  assert.deepEqual(await told(), ['Setup log', 'Terminal']);

  // A line that asks first: the question gives the focus back to the button when it closes.
  await page.evaluate(() => {
    const { rowMenu } = window.parts, b = window.partsBox(), told = window.told;
    const ask = () => window.confirmDialog('Delete this task?', 'The chat with its results stays.', 'Delete task');
    b.append(rowMenu('Backup', [{ label: 'Delete', danger: true, run: async () => told.push(await ask()) }]));
  });
  const ask = box.getByRole('button', { name: 'Options for Backup' }), cancel = page.locator('#confirm').getByRole('button', { name: 'Cancel' });
  await ask.focus(); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await cancel.waitFor();
  assert.equal(await focused(), 'Cancel');
  await cancel.click();
  await page.waitForFunction(() => !document.getElementById('confirm').open);
  assert.equal(await focused(), 'Options for Backup');
  assert.deepEqual(await told(), [false]);
});

test('a menu of the parts in an open dialog, as in Settings, opens inside the dialog, and Esc closes only the menu', async () => {
  await page.evaluate(() => {
    const { rowMenu, settingSection } = window.parts, told = window.told = [];
    const d = document.createElement('dialog'); d.id = 'partsDialog';
    // How many close listeners the dialog gets: one, however often a menu opens in it.
    window.closeListeners = 0;
    const add = d.addEventListener.bind(d);
    d.addEventListener = (type, ...rest) => { if (type === 'close') window.closeListeners++; return add(type, ...rest); };
    const s = settingSection({ id: 'tDialog', title: 'Environments', action: { label: '+ New', ariaLabel: 'New environment', menu: [{ label: 'Import', run: () => told.push('import') }] } });
    const size = label => ({ label, checked: label === 'Medium', run: () => told.push(label) });
    s.append(rowMenu('ARTEX', [{ label: 'Terminal', run: () => told.push('terminal') }, { label: 'Delete', danger: true, run: () => told.push('delete') }]),
      rowMenu('Text size', [size('Small'), size('Medium'), size('Large')]));
    d.appendChild(s); document.body.appendChild(d); d.showModal();
  });
  try {
    const dialog = page.locator('#partsDialog'), btn = dialog.getByRole('button', { name: 'Options for ARTEX' });
    // The rest of the page is inert under a modal dialog, so the menu is drawn in the dialog: seen, on top, focused, and
    // still right under its button.
    await btn.focus(); await page.keyboard.press('Enter');
    assert.deepEqual(await page.evaluate(() => {
      const m = document.querySelector('.menu'), r = m.getBoundingClientRect(), b = document.querySelector('#partsDialog .row-menu').getBoundingClientRect();
      return [m.parentElement.id, document.elementFromPoint(r.left + 8, r.top + 8).closest('.menu') === m, document.activeElement.textContent.trim(),
        Math.round(r.right - b.right), Math.round(r.top - b.bottom)];
    }), ['partsDialog', true, 'Terminal', 0, 6]);
    await page.keyboard.press('Escape');
    assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.menu').length, document.getElementById('partsDialog').open, document.activeElement.getAttribute('aria-label')]),
      [0, true, 'Options for ARTEX']);
    // Its lines can be clicked, and so can those of a section's action. The focus goes back to the button of the menu, so
    // that Tab goes on from there and not from the top of the dialog.
    await btn.click(); await page.getByRole('menuitem', { name: 'Delete' }).click();
    assert.equal(await focused(), 'Options for ARTEX');
    await dialog.getByRole('button', { name: 'New environment' }).click(); await page.getByRole('menuitem', { name: 'Import' }).click();
    assert.equal(await focused(), 'New environment');
    // A pick-one list opens on its current choice, in the dialog as in the page.
    const sizes = dialog.getByRole('button', { name: 'Options for Text size' });
    await sizes.focus(); await page.keyboard.press('Enter');
    assert.equal(await focused(), 'Medium');
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    assert.equal(await focused(), 'Options for Text size');
    // A menu left open goes with its dialog.
    await btn.click();
    await page.evaluate(() => document.getElementById('partsDialog').close());
    await page.waitForFunction(() => !document.querySelector('.menu'));
    assert.equal(await page.$eval('#partsDialog .row-menu', b => b.getAttribute('aria-expanded')), 'false');
    assert.deepEqual(await told(), ['delete', 'import', 'Large']);
    assert.equal(await page.evaluate(() => window.closeListeners), 1);
  } finally {
    await page.evaluate(() => { const d = document.getElementById('partsDialog'); if (d) { if (d.open) d.close(); d.remove(); } });
  }
});

test('meterEl and badge: values and kinds', async () => {
  const meters = await page.evaluate(() => {
    const { meterEl } = window.parts, b = window.partsBox();
    const look = o => {
      const r = meterEl(o), m = r.querySelector('.meter'); b.appendChild(r);
      return [r.className, r.querySelector('p') && r.querySelector('p').textContent, m.className, m.getAttribute('role'), m.getAttribute('aria-label'),
        m.getAttribute('aria-valuemin'), m.getAttribute('aria-valuemax'), m.getAttribute('aria-valuenow'), m.querySelector('i').style.width];
    };
    const budget = { label: 'Monthly budget used', text: '$3.20 of your $10.00 monthly budget', max: 10, warnAt: 8 };
    return [look({ ...budget, value: 3.2 }), look({ ...budget, value: 8.5, text: '$8.50 of your $10.00 monthly budget' }), look({ ...budget, value: 12.5, text: '$12.50 of your $10.00 monthly budget' }),
      look({ label: 'Storage used', value: 2.1, max: 5 }), look({ label: 'Nothing set yet', value: 3, max: 0 })];
  });
  assert.deepEqual(meters, [
    ['meter-row', '$3.20 of your $10.00 monthly budget', 'meter', 'meter', 'Monthly budget used', '0', '10', '3.2', '32%'],
    ['meter-row', '$8.50 of your $10.00 monthly budget', 'meter is-warn', 'meter', 'Monthly budget used', '0', '10', '8.5', '85%'],
    ['meter-row', '$12.50 of your $10.00 monthly budget', 'meter is-over', 'meter', 'Monthly budget used', '0', '10', '10', '100%'],
    ['meter-row', null, 'meter', 'meter', 'Storage used', '0', '5', '2.1', '42%'],
    ['meter-row', null, 'meter', 'meter', 'Nothing set yet', '0', '0', '0', '0%'],
  ]);
  assert.equal(await box.getByRole('meter', { name: 'Monthly budget used' }).count(), 3);

  const badges = await page.evaluate(() => { const { badge } = window.parts; return [badge('In use', 'ok'), badge('Changed', 'warn'), badge('Saved')].map(b => [b.tagName, b.className, b.textContent]); });
  assert.deepEqual(badges, [['SPAN', 'badge is-ok', 'In use'], ['SPAN', 'badge is-warn', 'Changed'], ['SPAN', 'badge', 'Saved']]);
});

test('setStatus and moreFold: the kinds of a status line and a closed fold', async () => {
  const seen = await page.evaluate(() => {
    const { setStatus } = window.parts, b = window.partsBox(), told = window.told;
    const line = document.createElement('p'); line.className = 'key-status'; line.id = 'tStatus'; line.setAttribute('role', 'status'); b.appendChild(line);
    const look = () => [line.className, line.getAttribute('role'), line.textContent, line.querySelector('svg') && line.querySelector('svg').getAttribute('width'),
      [...line.querySelectorAll('button')].map(x => `${x.textContent} ${x.className}`), line.matches(':empty')];
    const out = [];
    setStatus(line, 'busy', 'Checking the key'); out.push(look());
    setStatus(line, 'busy', 'Connecting…'); out.push(look());
    setStatus(line, 'ok', 'Key works and is saved. 12 models available.'); out.push(look());
    setStatus(line, 'warn', 'Saved on this device. It syncs when your server can be reached.'); out.push(look());
    setStatus(line, null, ''); out.push(look());
    setStatus(line, 'bad', 'Google refused this key. Check that you copied all of it.', { label: 'Save anyway', run: () => told.push('save anyway') }); out.push(look());
    const bare = document.createElement('p'); setStatus(bare, 'ok', 'Added.'); out.push([bare.className, bare.getAttribute('role'), bare.textContent]);
    // A class the page gave its line stays; only the kind changes.
    const own = document.createElement('p'); own.className = 'row-status'; setStatus(own, 'bad', 'No.'); setStatus(own, 'warn', 'Hm.'); out.push([own.className, own.textContent]);
    return out;
  });
  assert.deepEqual(seen, [
    ['key-status busy', 'status', 'Checking the key…', null, [], false],
    ['key-status busy', 'status', 'Connecting…', null, [], false],
    ['key-status ok', 'status', 'Key works and is saved. 12 models available.', '14', [], false],
    ['key-status warn', 'status', 'Saved on this device. It syncs when your server can be reached.', null, [], false],
    ['key-status', 'status', '', null, [], true],
    ['key-status bad', 'status', 'Google refused this key. Check that you copied all of it.Save anyway', '14', ['Save anyway btn btn-small'], false],
    ['key-status ok', 'status', 'Added.'],
    ['row-status key-status warn', 'Hm.'],
  ]);
  // The follow-up action in the line does its work.
  await box.getByRole('button', { name: 'Save anyway' }).click();
  assert.deepEqual(await told(), ['save anyway']);

  // A fold is closed, under 'More about this' or a summary of its own; a node that holds the text moves in with its id.
  const folds = await page.evaluate(() => {
    const { moreFold } = window.parts, b = window.partsBox();
    const help = document.createElement('p'); help.id = 'tKeysHelp'; help.textContent = 'Keys are kept in this browser and on your Sleutel server.';
    b.append(moreFold('Without a passphrase the keys are readable on this device.'), moreFold(help, 'Where keys are kept'));
    return [...b.querySelectorAll('details')].map(d => [d.className, d.open, d.querySelector('summary').textContent, d.children.length, d.lastElementChild.tagName, d.lastElementChild.id, d.lastElementChild.textContent]);
  });
  assert.deepEqual(folds, [
    ['set-more', false, 'More about this', 2, 'P', '', 'Without a passphrase the keys are readable on this device.'],
    ['set-more', false, 'Where keys are kept', 2, 'P', 'tKeysHelp', 'Keys are kept in this browser and on your Sleutel server.'],
  ]);
  const text = box.getByText('Without a passphrase the keys are readable on this device.');
  assert.equal(await text.isVisible(), false);
  await box.getByText('More about this').click();
  assert.equal(await text.isVisible(), true);
  assert.equal(await page.locator('#tKeysHelp').isVisible(), false);
});

test('in forced colours (Windows high contrast) a switch that is on, a chosen choice and the fill of a meter can still be seen, in a dark and a light palette', async () => {
  // There the browser paints backgrounds in its own colour, so a state shown by a background alone is gone. Each pair
  // differs only in its state: a switch on and off (of the parts and of a menu line), the middle one of three choices
  // with the same icon, chosen in one group and not in the other, and a meter at 60% and at 0%.
  await page.evaluate(() => {
    const { switchEl, segEl, meterEl } = window.parts, b = window.partsBox();
    const same = '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/></svg>';
    const meter = (id, value) => { const r = meterEl({ label: 'Storage used', value, max: 100 }); r.id = id; r.style.width = '240px'; return r; };
    const group = (id, value) => segEl({ id, label: id, value, icons: true, options: [['a', 'One', same], ['b', 'Two', same], ['c', 'Three', same]] });
    const tools = document.createElement('button'); tools.type = 'button'; tools.id = 'tTools'; tools.textContent = 'Tools';
    b.append(switchEl({ id: 'tOn', label: 'On', checked: true }), switchEl({ id: 'tOff', label: 'Off' }),
      group('tMiddle', 'b'), group('tLast', 'c'),
      meter('tFull', 60), meter('tEmpty', 0), tools);
  });
  const pic = loc => loc.screenshot();
  const differ = async (a, b) => Buffer.compare(await pic(a), await pic(b)) !== 0;
  const looks = {};
  try {
    for (const [name, forcedColors, colorScheme] of [['normal', 'none', 'dark'], ['forced dark', 'active', 'dark'], ['forced light', 'active', 'light']]) {
      await page.emulateMedia({ forcedColors, colorScheme });
      await page.evaluate(async () => {
        const { openMenu } = await import('/app/ui/menu.js');
        openMenu(document.getElementById('tTools'), [{ label: 'Web search', on: true, run() {} }, { label: 'Web search', on: false, run() {} }]);
      });
      const lines = page.locator('.menu [role=menuitemcheckbox] .menu-switch'), middle = id => box.locator(`#${id} .seg-btn`).nth(1);
      looks[name] = { switch: await differ(box.locator('#tOn'), box.locator('#tOff')), menuSwitch: await differ(lines.nth(0), lines.nth(1)),
        choice: await differ(middle('tMiddle'), middle('tLast')), meter: await differ(box.locator('#tFull .meter'), box.locator('#tEmpty .meter')) };
      await page.evaluate(async () => (await import('/app/ui/menu.js')).closeMenu());
    }
  } finally { await page.emulateMedia({ forcedColors: 'none', colorScheme: 'light' }); }
  const seen = { switch: true, menuSwitch: true, choice: true, meter: true };
  assert.deepEqual(looks, { normal: seen, 'forced dark': seen, 'forced light': seen });
});
