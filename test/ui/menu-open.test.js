'use strict';
// Menus open where they should and say what each line does (ui/menu.js, ui/plusmenu.js). The + menu and its menus open
// on their first line, pick-one lists on the current choice; a line shows an arrow, a switch or a check mark by what it
// does; the button of an open menu says so, and stays free for the click that closes it; a menu opened in a dialog is
// drawn in that dialog; and after a pick the focus goes back to the button of the menu (or to where the menu was opened
// from), or on to what the line opened.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done } = require('./lib');

let app, ui, page;
// What the pretend model calls a chat: the word after "Answer for" in its first message ("say: Answer for Walnuts" gives
// a chat called Walnuts).
function names(req) {
  if (req.stream) return;
  const first = (/^User message:\n([^\n]*)/.exec(req.said) || [])[1], m = first && /^say: Answer for ([^\n,]+)/.exec(first);
  return m ? { text: m[1] } : undefined;
}
before(async () => {
  app = await stack(); app.model.script(names); ui = await open(app, { viewport: { width: 1280, height: 860 } }); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));      // nothing runs on this computer
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const LOAD = /^Failed to load resource: (net::ERR_CONNECTION_REFUSED|net::ERR_FAILED|the server responded with a status of 40[01] )/;
// The label of a menu line is the first text of its first span; anything else is named by its id or its aria-label.
const focused = () => page.evaluate(() => {
  const e = document.activeElement;
  return !e ? null : e.closest('.menu') ? e.querySelector('span').firstChild.textContent : e.id || e.getAttribute('aria-label') || e.textContent.trim();
});
// The menu that is open: the line that has the focus, how far it is scrolled, whether it says that more lines are below,
// and where it is drawn (body, or the id of the dialog it is in).
const menu = () => page.evaluate(() => {
  const m = document.querySelector('.menu'), a = document.activeElement;
  if (!m) return null;
  return { focus: m.contains(a) ? a.querySelector('span').firstChild.textContent : null, scrollTop: m.scrollTop, more: m.classList.contains('can-scroll'),
    in: m.parentElement === document.body ? 'body' : m.parentElement.id };
});
const labels = () => page.locator('.menu button').evaluateAll(bs => bs.map(b => b.querySelector('span').firstChild.textContent));
async function pick(label) {
  const i = (await labels()).indexOf(label);
  assert.ok(i >= 0, `the menu has no line "${label}", it has: ${(await labels()).join(', ')}`);
  await page.locator('.menu button').nth(i).click();
}
const closeAll = async () => {
  for (let i = 0; i < 5 && await page.evaluate(() => !!document.querySelector('.menu, dialog[open]')); i++) await page.keyboard.press('Escape');
};
const plus = async () => { await closeAll(); await page.click('#attach'); await page.waitForSelector('.menu'); };
const expanded = sel => page.$eval(sel, b => [b.getAttribute('aria-haspopup'), b.getAttribute('aria-expanded')]);
// Whether the middle of the element is free: a click there reaches it, and not a menu drawn over it.
const free = sel => page.$eval(sel, b => {
  const r = b.getBoundingClientRect();
  return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
});
// Whether the open menu lies inside the window, 8px from its edges, and clear of the element (no part of it over it).
const placed = sel => page.$eval(sel, b => {
  const m = document.querySelector('.menu').getBoundingClientRect(), r = b.getBoundingClientRect();
  return { inWindow: m.top >= 8 && m.bottom <= innerHeight - 8, clear: m.bottom <= r.top || m.top >= r.bottom || m.right <= r.left || m.left >= r.right };
});
// Every switch of the + menu and its menus on, or back off (Read links is on by default and stays on).
const everything = on => ui.sl(on => {
  const sl = window.__sl, S = sl.S;
  S.saveTokens = on; S.planMode = on; S.council.on = on; S.sandbox.on = on; S.compare.on = on; S.mask.on = on;
  S.research = on; S.webSearch = on; S.readLinks = true;
  S.skills.forEach(k => { k.on = on; });
  if (!S.connectors.some(c => c.id === 'tickets')) S.connectors.push({ id: 'tickets', name: 'Tickets', url: 'https://tickets.example.com/mcp', on });
  S.connectors.forEach(c => { c.on = on; });
  sl.saveSettings(); sl.renderModes();
}, on);
// A chat with one message and its reply, named by the pretend model after the message.
async function chat(name) {
  await closeAll(); await ui.sl(() => { if (!document.getElementById('main').classList.contains('is-home')) window.__sl.newChat(); });
  await page.fill('#input', `say: Answer for ${name}`); await page.press('#input', 'Enter');
  await page.waitForFunction(n => { const t = document.getElementById('topTitle').textContent; return t === n || t.endsWith(' / ' + n); }, name,
    { timeout: 30000 });
}
// A button of the test's own that opens a menu through openMenu when clicked: at the start of where (in a dialog), or
// else on its own over the middle of the page. A picked line writes its label in window.told.
const testButton = (where, id, items, opts) => page.evaluate(async ([where, id, items, opts]) => {
  const { openMenu } = await import('/app/ui/menu.js');
  const told = window.told = window.told || [];
  const b = document.createElement('button'); b.type = 'button'; b.id = id; b.textContent = id;
  if (!where) b.style.cssText = 'position:fixed;left:620px;top:140px;z-index:45';
  b.addEventListener('click', () => openMenu(b, items.map(it => ({ ...it, run: () => told.push(it.label) })), opts));
  (where ? document.querySelector(where) : document.body).prepend(b);
}, [where, id, items, opts]);

test('the + menu opens on its first line, scrolled to the top, with every switch on', async () => {
  await everything(true);
  try {
    // On a computer, on the start screen: the menu is taller than the room under and above the + button.
    await plus();
    assert.deepEqual(await menu(), { focus: 'Add files or photos', scrollTop: 0, more: true, in: 'body' });
    assert.equal(await page.evaluate(() => {
      const m = document.querySelector('.menu'); return m.querySelector('button').getBoundingClientRect().top >= m.getBoundingClientRect().top;
    }), true);
    // It stands next to the + button, which stays free: a second click on it closes the menu, and the focus is on it.
    assert.deepEqual(await placed('#attach'), { inWindow: true, clear: true });
    assert.equal(await free('#attach'), true);
    await page.click('#attach');
    assert.equal(await menu(), null); assert.equal(await focused(), 'attach');
    // The soft edge at the bottom says that more lines are below; at the end of the list it goes.
    await plus();
    await page.evaluate(() => { const m = document.querySelector('.menu'); m.scrollTop = m.scrollHeight; });
    await page.waitForFunction(() => !document.querySelector('.menu').classList.contains('can-scroll'));
    await closeAll();
    // On a phone, on the start screen and in a chat. Next to the + button there is no room: on the start screen the menu
    // takes the larger room, above or under the button, and scrolls there; in a chat it opens above it. The button stays
    // free in both, so a second tap on it closes the menu.
    await page.setViewportSize({ width: 390, height: 844 }); await ui.reload();
    await plus();
    assert.deepEqual(await menu(), { focus: 'Add files or photos', scrollTop: 0, more: true, in: 'body' });
    assert.deepEqual(await placed('#attach'), { inWindow: true, clear: true });
    assert.equal(await free('#attach'), true);
    await page.click('#attach');
    assert.equal(await menu(), null); assert.equal(await focused(), 'attach');
    await chat('Pebbles');
    await plus();
    assert.deepEqual(await menu(), { focus: 'Add files or photos', scrollTop: 0, more: true, in: 'body' });
    assert.deepEqual(await placed('#attach'), { inWindow: true, clear: true });
    assert.equal(await free('#attach'), true);
    await page.click('#attach'); assert.equal(await menu(), null);
  } finally {
    // Back on a computer, with the sidebar open again (a phone closes it, and the next save keeps that for this device).
    await closeAll(); await page.setViewportSize({ width: 1280, height: 860 }); await ui.reload();
    if (await page.evaluate(() => document.getElementById('app').classList.contains('side-closed'))) await page.click('#openSide');
    await everything(false);
  }
});

test('a submenu of the + menu opens on Back', async () => {
  await everything(true);
  try {
    for (const line of ['Work plan', 'Multi-agent', 'Privacy mask', 'Save tokens', 'Skills', 'Connectors', 'Compare models', 'Create']) {
      await plus(); await pick(line);
      const m = await menu();
      assert.deepEqual([m.focus, m.scrollTop], ['Back', 0], line);
      assert.equal((await labels())[0], 'Back', line);
    }
    // A long list whose only line that is on is its last one still opens at the top, on Back.
    await ui.sl(() => {
      const S = window.__sl.S; window.skillsWere = S.skills;
      S.skills = Array.from({ length: 24 }, (_, i) => ({ id: 'k' + i, name: `Skill ${i + 1}`, on: i === 23, instructions: 'Made up.' }));
    });
    await plus(); await pick('Skills');
    assert.deepEqual(await menu(), { focus: 'Back', scrollTop: 0, more: true, in: 'body' });
    // A switch in it keeps its place when it is switched: the menu is drawn again with the focus still on it.
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp');        // round to Edit a skill, New skill, Skill 24
    assert.equal(await focused(), 'Skill 24');
    const top = await page.$eval('.menu', m => m.scrollTop);
    assert.ok(top > 0, 'the last skill is further down');
    await page.keyboard.press('Enter');
    assert.equal(await focused(), 'Skill 24'); assert.equal(await page.$eval('.menu', m => m.scrollTop), top);
    assert.equal(await ui.sl(() => window.__sl.S.skills[23].on), false);
    // The same in a short menu, where Back then leads to the + menu, which opens on its first line again.
    await closeAll(); await plus(); await pick('Work plan');
    await page.keyboard.press('ArrowDown'); assert.equal(await focused(), 'Work plan');
    await page.keyboard.press('Enter');
    assert.equal(await focused(), 'Work plan'); assert.equal(await ui.sl(() => window.__sl.S.planMode), false);
    await page.keyboard.press('ArrowUp'); assert.equal(await focused(), 'Back');
    await page.keyboard.press('Enter');
    assert.equal((await menu()).focus, 'Add files or photos');
    // A pick-one list among them (pick) opens on its current choice.
    await closeAll();
    await page.evaluate(async () => {
      const { subMenu } = await import('/app/ui/plusmenu.js');
      subMenu([{ label: 'Default', checked: false, run() {} }, { label: 'ARTEX', checked: true, run() {} }], { pick: true });
    });
    assert.equal((await menu()).focus, 'ARTEX');
    assert.equal(await page.$eval('.menu button:nth-of-type(3)', b => b.getAttribute('role')), 'menuitemradio');
  } finally {
    await closeAll();
    await ui.sl(() => { const S = window.__sl.S; if (window.skillsWere) S.skills = window.skillsWere; window.__sl.saveSettings(); });
    await everything(false);
  }
});

test('the model menu and Effort open on the current choice', async () => {
  await closeAll();
  // The model menu: on the model that answers now, also when that is not the first of its list.
  await page.click('#modelBtn'); await page.waitForSelector('.menu');
  const was = await page.textContent('#modelName');
  assert.equal(await focused(), was);
  assert.equal(await page.evaluate(() => !!document.activeElement.querySelector('.check')), true);
  // Another model of the same service, the last of its list.
  const other = await page.evaluate(() => {
    const group = [];
    for (let n = document.activeElement; n && !n.classList.contains('menu-head'); n = n.previousElementSibling) group.unshift(n);
    for (let n = document.activeElement.nextElementSibling; n && n.matches('button'); n = n.nextElementSibling) group.push(n);
    return group.map(b => b.querySelector('span').firstChild.textContent).filter(l => !/^(Show|Hide) /.test(l)).pop();
  });
  assert.notEqual(other, was, 'the service has more than one model');
  await pick(other);
  try {
    await page.click('#modelBtn'); await page.waitForSelector('.menu');
    assert.equal(await focused(), other);
    // Effort, from its line in the model menu: on the effort chosen now.
    await pick('Effort');
    const effort = await page.textContent('#effortName');
    assert.equal(await focused(), effort);
    const higher = (await labels()).find(l => l !== effort && l !== 'Back');            // the submenu starts with Back, to the model menu
    await pick(higher);
    await page.click('#modelBtn'); await pick('Effort');
    assert.equal(await focused(), higher);
    await pick(effort);
    // Esc closes the menu and gives the focus back to its button.
    await page.click('#modelBtn'); await page.keyboard.press('Escape');
    assert.equal(await menu(), null); assert.equal(await focused(), 'modelBtn');
  } finally {
    await closeAll(); await page.click('#modelBtn'); await pick(was);
  }
});

// + › Computer was a pick-one list of environments, and opened on the one of the chat. A chat can have several computers
// now: the environments are switches, and the menu opens on Back, as the other menus with switches do.
test('the Computer menu of the + menu opens on Back: its environments are switches, not a pick-one list', async () => {
  await closeAll();
  // Two environments of one's own, the second one used for new chats and switched on, with the computer on.
  await ui.sl(() => {
    const S = window.__sl.S; window.sandboxWas = { envs: S.sandbox.envs, env: S.sandbox.env, on: S.sandbox.on, seeded: S.sandbox.seeded };
    S.sandbox.envs = [...(S.sandbox.envs || []), { id: 'quiet', name: 'Quiet room', net: 'none' }, { id: 'loud', name: 'Loud room', net: 'open' }];
    S.sandbox.env = 'loud'; S.sandbox.on = true; window.__sl.saveSettings(); window.__sl.renderModes();
  });
  try {
    await plus(); await pick('Computer');
    assert.equal((await labels())[0], 'Back');
    assert.equal((await menu()).focus, 'Back');
    assert.deepEqual(await page.locator('.menu button').evaluateAll(bs => bs.filter(b => /room$/.test(b.querySelector('span').firstChild.textContent))
      .map(b => [b.querySelector('span').firstChild.textContent, b.getAttribute('role'), b.getAttribute('aria-checked')])),
    [['Quiet room', 'menuitemcheckbox', 'false'], ['Loud room', 'menuitemcheckbox', 'true']]);
    assert.equal(await page.locator('.menu [role=menuitemradio]').count(), 0);
  } finally {
    await closeAll();
    await ui.sl(() => { const S = window.__sl.S; Object.assign(S.sandbox, window.sandboxWas); window.__sl.saveSettings(); window.__sl.renderModes(); });
  }
});

// openProjectMenu (features/projects.js) passes pick: true to subMenu, so the list opens on the current project.
test('the pick-one lists of the + menu open on the current choice: the projects under Move to project', async () => {
  await closeAll();
  // Thirty projects, with the open chat (or the next one) in the 28th: far down a list that scrolls.
  await ui.sl(() => {
    const sl = window.__sl, c = sl.current();
    for (let i = 1; i <= 30; i++) sl.app.projects.push({ id: 'mo' + i, name: `Project ${i}`, instructions: '', kb: [] });
    if (c) c.projectId = 'mo28'; else sl.app.draftProject = 'mo28';
    sl.saveProjects(); sl.saveChats(); sl.renderAll();
  });
  try {
    // With a chat open the line reads Move to project, on the start screen Add to project (changed on purpose, IMPROVE4 gui-6).
    await plus(); await pick(await ui.sl(() => window.__sl.current() ? 'Move to project' : 'Add to project'));
    assert.equal((await labels())[0], 'Back');
    assert.equal((await menu()).focus, 'Project 28');
    assert.equal(await page.evaluate(() => {
      const m = document.querySelector('.menu').getBoundingClientRect(), b = document.activeElement.getBoundingClientRect();
      return b.top >= m.top && b.bottom <= m.bottom;
    }), true, 'the chosen project is in sight');
  } finally {
    await closeAll();
    await ui.sl(() => {
      const sl = window.__sl, c = sl.current(), ours = id => /^mo\d+$/.test(id || '');
      sl.app.projects = sl.app.projects.filter(p => !ours(p.id));
      if (c && ours(c.projectId)) delete c.projectId;
      sl.app.draftProject = null; sl.saveProjects(); sl.saveChats(); sl.renderAll();
    });
  }
});

test('line kinds: a submenu has an arrow, a switch is a menuitemcheckbox, a pick-one line a menuitemradio with ✓, a dialog line has no mark', async () => {
  await closeAll();
  const lines = () => page.evaluate(() => [...document.querySelectorAll('.menu button')].map(b => {
    const right = b.querySelector('.right:not(.menu-kbd)'), kbd = b.querySelector('.menu-kbd');
    return [b.querySelector('span').firstChild.textContent, b.getAttribute('role'), b.getAttribute('aria-checked'), b.getAttribute('aria-haspopup'),
      (right ? `[${right.textContent}${right.querySelector('svg') ? '>' : ''}]` : '')
        + (kbd ? `[${kbd.textContent}${kbd.classList.contains('right') ? '' : ' (not right)'}]` : ''),
      b.querySelector('.menu-switch') ? 'switch' : b.querySelector('.check') ? '✓' : '', b.classList.contains('is-danger') ? 'red' : ''].join(' | ');
  }));
  await testButton(null, 'kinds', [
    { label: 'Create', menu: true }, { label: 'Project', right: 'Garden', menu: true }, { label: 'Read links', on: true }, { label: 'Research', on: false },
    { heading: 'Model' }, { label: 'Claude Haiku 5.5', checked: false }, { label: 'Claude Sonnet 5.5', checked: true },
    { heading: 'More' }, { label: 'Labels', right: 'work', dialog: true }, { label: 'Rename' }, { label: 'Add files or photos', kbd: 'Ctrl+U' },
    { label: 'Delete', danger: true },
  ], { pick: true });
  await page.click('#kinds');
  try {
    assert.deepEqual(await lines(), [
      'Create | menuitem |  | menu | [>] |  | ',
      'Project | menuitem |  | menu | [Garden>] |  | ',
      'Read links | menuitemcheckbox | true |  |  | switch | ',
      'Research | menuitemcheckbox | false |  |  | switch | ',
      'Claude Haiku 5.5 | menuitemradio | false |  |  |  | ',
      'Claude Sonnet 5.5 | menuitemradio | true |  |  | ✓ | ',
      'Labels | menuitem |  | dialog | [work] |  | ',
      'Rename | menuitem |  |  |  |  | ',
      'Add files or photos | menuitem |  |  | [Ctrl+U] |  | ',
      'Delete | menuitem |  |  |  |  | red',
    ]);
    // A pick-one list opens on its choice, not on a switch that is on above it.
    assert.equal(await focused(), 'Claude Sonnet 5.5');
    // Lines that still pass only checked or right keep their check mark and their arrow; the menu opens on the check.
    await closeAll(); await page.evaluate(() => document.getElementById('kinds').remove());
    await testButton(null, 'legacy', [{ label: 'Web search', checked: false }, { label: 'Read links', checked: true }, { label: 'Skills', right: ' ' }]);
    await page.click('#legacy');
    assert.deepEqual(await lines(), ['Web search | menuitem |  |  |  |  | ', 'Read links | menuitem |  |  |  | ✓ | ',
      'Skills | menuitem |  |  | [ >] |  | ']);
    assert.equal(await focused(), 'Read links');
    // Arrows go round, Enter picks.
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); assert.equal(await focused(), 'Web search');
    await page.keyboard.press('ArrowUp'); assert.equal(await focused(), 'Skills');
    await page.keyboard.press('Enter');
    assert.equal(await menu(), null); assert.deepEqual(await page.evaluate(() => window.told), ['Skills']);
  } finally {
    await closeAll(); await page.evaluate(() => { for (const id of ['kinds', 'legacy']) document.getElementById(id)?.remove(); window.told = []; });
  }
});

test('the button of an open menu says it is expanded', async () => {
  await chat('Walnuts');
  for (const [button, open] of [['#attach', () => page.click('#attach')], ['#modelBtn', () => page.click('#modelBtn')],
    ['#chatList .chat-more[aria-label="Options for Walnuts"]', async () => {
      const b = page.locator('#chatList .chat-more[aria-label="Options for Walnuts"]'); await b.hover(); await b.click();
    }]]) {
    await closeAll(); await open(); await page.waitForSelector('.menu');
    assert.deepEqual(await expanded(button), ['menu', 'true'], button);
    await page.keyboard.press('Escape');
    assert.deepEqual(await expanded(button), ['menu', 'false'], button);
  }
  // The + button stays expanded while one of its menus is open in the place of the + menu.
  await plus(); await pick('Work plan');
  assert.deepEqual(await expanded('#attach'), ['menu', 'true']);
  await page.mouse.click(900, 300);
  assert.equal(await menu(), null); assert.deepEqual(await expanded('#attach'), ['menu', 'false']);
  // A button that did not say it opens a menu says so once it does.
  await testButton(null, 'plain', [{ label: 'One' }]);
  try {
    assert.deepEqual(await expanded('#plain'), [null, null]);
    await page.click('#plain'); assert.deepEqual(await expanded('#plain'), ['menu', 'true']);
    await page.click('#plain'); assert.equal(await menu(), null); assert.deepEqual(await expanded('#plain'), ['menu', 'false']);
  } finally { await page.evaluate(() => document.getElementById('plain')?.remove()); }
});

test('a menu opened in a dialog is drawn in that dialog: the parts in Settings, a menu in an editor, and an editor over Settings', async () => {
  await closeAll();
  await page.click('#openSettings'); await page.waitForSelector('#settings[open]');
  // The parts of Settings (ui/controls.js): a row menu and the action of a section, at the top of the page shown.
  await page.evaluate(async () => {
    const { rowMenu, settingSection } = await import('/app/ui/controls.js'), told = window.told = [];
    const s = settingSection({ id: 'tMenus', title: 'Tasks',
      action: { label: '+ New', ariaLabel: 'New task', menu: [{ label: 'From a template', run: () => told.push('template') }] } });
    s.append(rowMenu('Morning check', [{ label: 'Run now', run: () => told.push('run') }, { label: 'Delete', danger: true, run: () => told.push('delete') }]));
    s.id = 'tMenusBox'; document.getElementById('setBody').prepend(s);
  });
  const where = () => page.evaluate(() => {
    const m = document.querySelector('.menu'), r = m.getBoundingClientRect(), b = m._anchor.getBoundingClientRect();
    return { in: m.parentElement.id, seen: m.contains(document.elementFromPoint(r.left + 10, r.top + 10)), under: Math.round(r.top - b.bottom),
      focus: document.activeElement.textContent.trim() };
  });
  try {
    const row = page.getByRole('button', { name: 'Options for Morning check' });
    await row.focus(); await page.keyboard.press('Enter');
    assert.deepEqual(await where(), { in: 'settings', seen: true, under: 6, focus: 'Run now' });
    // Esc closes the menu only; Settings stays open, and the focus is back on the button.
    await page.keyboard.press('Escape');
    assert.deepEqual([await menu(), await page.evaluate(() => document.getElementById('settings').open), await focused()],
      [null, true, 'Options for Morning check']);
    await row.click(); await pick('Delete');
    assert.equal(await focused(), 'Options for Morning check');
    await page.getByRole('button', { name: 'New task' }).click();
    assert.equal((await where()).in, 'settings');
    await pick('From a template');
    assert.equal(await focused(), 'New task');
    // A menu of any feature, in Settings: opened on its first line or on its choice, as asked.
    await testButton('#tMenusBox', 'inSettings', [{ label: 'Small', checked: false }, { label: 'Medium', checked: true }, { label: 'Large', checked: false }],
      { pick: true });
    await page.click('#inSettings');
    assert.deepEqual(await where(), { in: 'settings', seen: true, under: 6, focus: 'Medium' });
    // A click elsewhere in Settings closes the menu and leaves Settings open.
    await page.click('#setTitle');
    assert.deepEqual([await menu(), await page.evaluate(() => document.getElementById('settings').open)], [null, true]);
    // An editor over Settings: the menu is drawn in the editor, the dialog on top.
    await page.evaluate(() => {
      const d = document.getElementById('editor'), box = document.createElement('div'); box.id = 'edTest';
      (d.querySelector('.dlg-body') || d).prepend(box); d.showModal();
    });
    await testButton('#edTest', 'inEditor', [{ label: 'Back' }, { label: 'Medium', checked: true }], { focus: 'first' });
    await page.click('#inEditor');
    assert.deepEqual(await where(), { in: 'editor', seen: true, under: 6, focus: 'Back' });
    await page.keyboard.press('Escape');
    const opened = () => page.evaluate(() => ['.menu', '#editor[open]', '#settings[open]'].map(q => !!document.querySelector(q)));
    assert.deepEqual(await opened(), [false, true, true]);
    assert.equal(await focused(), 'inEditor');
    await page.click('#inEditor'); await pick('Medium');
    assert.equal(await focused(), 'inEditor');
    // A menu left open goes with its dialog, and its button says it is closed.
    await page.click('#inEditor');
    await page.evaluate(() => document.getElementById('editor').close());
    await page.waitForFunction(() => !document.querySelector('.menu'));
    assert.deepEqual(await expanded('#inEditor'), ['menu', 'false']);
    await row.click(); assert.equal((await where()).in, 'settings');
    await page.evaluate(() => document.getElementById('settings').close());
    await page.waitForFunction(() => !document.querySelector('.menu'));
    assert.deepEqual(await expanded('#tMenusBox .row-menu'), ['menu', 'false']);
    assert.deepEqual(await page.evaluate(() => window.told), ['delete', 'template', 'Medium']);
  } finally {
    await closeAll();
    await page.evaluate(() => { for (const id of ['tMenusBox', 'edTest']) document.getElementById(id)?.remove(); window.told = []; });
  }
});

test('after a pick the focus goes back to the button of the menu, or on to what the line opened', async () => {
  await closeAll();
  // A line that does its work: the focus is on the button again, and lastAnchor() names that button.
  await testButton(null, 'works', [{ label: 'Copy' }, { label: 'Share' }]);
  try {
    await page.click('#works'); await pick('Share');
    assert.equal(await focused(), 'works');
    assert.equal(await page.evaluate(async () => (await import('/app/ui/menu.js')).lastAnchor().id), 'works');
  } finally { await page.evaluate(() => { document.getElementById('works')?.remove(); window.told = []; }); }
  // A menu drawn at the ⋯ of a row but opened with Shift+F10 on the name of that row (returnTo): Esc and a picked line
  // give the focus back to the name, the line runs with the focus there, and lastAnchor() names it.
  await page.evaluate(async () => {
    const { openMenu } = await import('/app/ui/menu.js'), told = window.told = [];
    const row = document.createElement('div'), name = document.createElement('button'), more = document.createElement('button');
    row.id = 'testRow'; row.style.cssText = 'position:fixed;left:620px;top:140px;z-index:45;display:flex;gap:8px';
    name.id = 'rowName'; name.textContent = 'Row name'; more.id = 'rowMore'; more.textContent = 'More';
    name.addEventListener('keydown', e => {
      if (e.key !== 'F10' || !e.shiftKey) return;
      e.preventDefault(); openMenu(more, [{ label: 'Pin', run: () => told.push('Pin, focus on ' + document.activeElement.id) }], { returnTo: name });
    });
    row.append(name, more); document.body.append(row);
  });
  try {
    await page.focus('#rowName'); await page.keyboard.press('Shift+F10');
    assert.deepEqual([await focused(), await expanded('#rowMore')], ['Pin', ['menu', 'true']]);
    await page.keyboard.press('Escape');
    assert.deepEqual([await menu(), await focused()], [null, 'rowName']);
    await page.keyboard.press('Shift+F10'); await page.keyboard.press('Enter');
    assert.deepEqual([await menu(), await focused(), await page.evaluate(() => window.told)], [null, 'rowName', ['Pin, focus on rowName']]);
    assert.equal(await page.evaluate(async () => (await import('/app/ui/menu.js')).lastAnchor().id), 'rowName');
  } finally { await page.evaluate(() => { document.getElementById('testRow')?.remove(); window.told = []; }); }
  // A line that opens another menu: that menu has the focus.
  await plus(); await pick('Work plan');
  assert.equal(await focused(), 'Back');
  // A line that opens a dialog: the dialog has the focus, and gives it back to the button of the menu when it closes.
  await plus(); await pick('Settings'); await page.waitForSelector('#settings[open]');
  assert.equal(await page.evaluate(() => document.getElementById('settings').contains(document.activeElement)), true);
  assert.equal(await page.evaluate(async () => (await import('/app/ui/menu.js')).lastAnchor().id), 'attach');
  await page.click('#setClose'); await page.waitForFunction(() => !document.querySelector('#settings').open);
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'attach');
  // A chat deleted from its ⋯ goes at once since UX-FEATURES, with Undo in the toast in place of the question: Undo gives
  // the focus back to the ⋯ of that chat, as Cancel of the question did.
  await chat('Hazelnuts');
  const more = page.locator('#chatList .chat-more[aria-label="Options for Hazelnuts"]');
  await more.hover(); await more.click(); await pick('Delete'); await page.waitForSelector('#toast.is-on .toast-undo');
  assert.equal(await page.evaluate(() => document.getElementById('confirm').open), false);
  await page.click('#toast .toast-undo');
  await page.waitForFunction(() => document.activeElement && document.activeElement.getAttribute('aria-label') === 'Options for Hazelnuts');
  // A line that puts the focus somewhere itself keeps it there: Rename, in the name of the chat.
  await more.hover(); await more.click(); await pick('Rename');
  await page.waitForFunction(() => document.activeElement && document.activeElement.matches('input.chat-rename'));
  await page.keyboard.press('Escape');
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !LOAD.test(e)), []); });
