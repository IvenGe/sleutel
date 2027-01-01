'use strict';
// A menu as it stands next to the rest of the page (ui/menu.js): it follows its button when the page under it scrolls
// and closes once that button is out of sight, also when a sync or a reply drew that button anew; a new chat or another
// chat closes it (ui/navigation.js); a line picked after a sync pull acts on the settings and the chat as they are then
// (features/council.js, features/projects.js); a greyed-out pill and its menu say why, also to a screen reader, and say
// it as it is now (ui/modes.js, ui/plusmenu.js); and the lines of the + menu say what they open (sandbox/menu.js,
// features/council.js, ui/settings.js). With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/menu-follow.test.js
// The tests share one page. The last one turns encryption on, so it has to run last. Every key, password and name is made
// up; the websites are example.com.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, ui, page;
before(async () => {
  app = await stack(); ui = await open(app); page = ui.page;
  await page.route(/^http:\/\/localhost:\d+\//, r => r.abort('connectionrefused'));          // nothing runs on this computer
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

const S = (fn, arg) => ui.sl(fn, arg);
// What another device of the same person does, straight at the server.
const api = (method, route, body) => fetch(app.url + 'api' + route, { method, headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined }).then(r => r.json());
// Its chats and settings go up as a device of Release 1 sends them (test/ui/sync-probe.js).
const phone = () => probe.asDevice(app, 'phone');
// The text of the toast that shows, or '' when none does.
const toastText = () => page.evaluate(() => { const t = document.getElementById('toast'); return t.classList.contains('is-on') ? t.textContent : ''; });
// The menu that is open, a line per row: '! …' for the text above its lines, '# …' for a heading, '= …' for the note
// under them, and the label of a line without what is under it.
const menuLines = () => page.evaluate(() => [...document.querySelector('.menu').children].map(n => n.classList.contains('menu-intro') ? '! ' + n.textContent
  : n.classList.contains('menu-head') ? '# ' + n.textContent : n.classList.contains('menu-note') ? '= ' + n.textContent : n.querySelector('span').firstChild.textContent));
const closeAll = async () => { for (let i = 0; i < 4 && await page.evaluate(() => !!document.querySelector('.menu, dialog[open]')); i++) await page.keyboard.press('Escape'); };
// A line of the open menu, by the start of its text.
const lineOf = label => page.locator('.menu button', { hasText: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).first();
// The text of a pill above the message box, by its words.
const pill = text => page.locator('#modes .pill-text', { hasText: new RegExp('^' + text + '$') });
// What a screen reader gets for the element of a locator: its role, its name and its description, from the
// accessibility tree of the browser. The element is marked for that moment, so that the browser can be asked for it.
async function heard(locator) {
  await locator.evaluate(n => n.setAttribute('data-heard', ''));
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '[data-heard]' });
    const [n] = (await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false })).nodes;
    return { role: n.role ? n.role.value : '', name: n.name ? n.name.value : '', description: n.description ? n.description.value : '' };
  } finally { await cdp.detach().catch(() => {}); await locator.evaluate(n => n.removeAttribute('data-heard')).catch(() => {}); }
}

/* ---- the lines of the + menu ---- */

// A line of the + menu that opens a menu has its arrow and says so (aria-haspopup), with nothing before the arrow while
// its feature is off, and the line of Settings says that it opens a dialog. Before, Computer had the arrow but did not
// say that it opens a menu, Computer and Multi-agent had a blank before their arrow, and Settings said nothing.
test('the + menu: Computer and Multi-agent say that they open a menu, and Settings that it opens a dialog', async () => {
  await closeAll(); await page.click('#attach'); await page.waitForSelector('.menu');
  const kinds = await page.evaluate(() => ['Computer', 'Multi-agent', 'Settings'].map(name => {
    const b = [...document.querySelectorAll('.menu [role^="menuitem"]')].find(x => x.querySelector('span').firstChild.textContent === name), r = b.querySelector('.right');
    return [name, b.getAttribute('role'), b.getAttribute('aria-haspopup'), r ? JSON.stringify(r.textContent) + (r.querySelector('svg') ? ' and the arrow' : '') : 'nothing at the right'];
  }));
  await closeAll();
  assert.deepEqual(kinds, [['Computer', 'menuitem', 'menu', '"" and the arrow'], ['Multi-agent', 'menuitem', 'menu', '"" and the arrow'],
    ['Settings', 'menuitem', 'dialog', 'nothing at the right']]);
});

/* ---- a greyed-out pill and its menu ---- */

const why = 'Not available for this model. Works with Anthropic and OpenAI models.';
// Research and the connector Tickets switched on, the connector Notes off, and a model that cannot use tools: the pills
// of Research and Tickets are greyed out. putBack() goes back to a model that can, with nothing switched on.
async function greyed() {
  await closeAll();
  await S(() => {
    const sl = window.__sl; sl.S.research = true;
    sl.S.connectors = [{ id: 'tickets', name: 'Tickets', url: 'https://tickets.example.com/mcp', on: true }, { id: 'notes', name: 'Notes', url: 'https://notes.example.com/mcp', on: false }];
    sl.saveSettings(); sl.renderModes();
  });
  await ui.use('deepseek', 'deepseek-flash');
}
async function putBack() {
  await closeAll(); await ui.use('anthropic', 'claude-haiku-5-5');
  await S(() => { const sl = window.__sl; sl.S.research = false; sl.S.connectors = []; sl.saveSettings(); sl.renderModes(); });
}

// What a pointer gets from the tooltip of a greyed-out pill, a screen reader gets after the name of the pill; and in the
// menu that pill opens, where a screen reader reads only the lines, the text above them is the description of the menu.
// Before, both pills sounded like pills that work, and the menu had neither a name nor a description.
test('a greyed-out pill, and the menu it opens, say why to a screen reader', async () => {
  await greyed();
  try {
    assert.deepEqual(await heard(pill('Research')), { role: 'button', name: 'Research', description: why });
    const tickets = await heard(pill('Tickets'));
    assert.deepEqual([tickets.name, tickets.description], ['Tickets', why]);
    await pill('Tickets').click(); await page.waitForSelector('.menu');
    assert.equal((await menuLines())[0], '! ' + why);
    assert.deepEqual(await heard(page.locator('.menu')), { role: 'menu', name: '', description: why });
  } finally { await putBack(); }
});

// The reason at the top of a greyed-out pill's menu is the pill's reason as it is when the menu is drawn: a pull may
// bring a model that can use tools while the menu is open, and the menu a line draws again at the pill then has none.
// Before, it kept the reason the pill had when it was clicked.
test('the menu of a greyed-out pill drops the reason once the pill has none', async () => {
  await greyed();
  try {
    await pill('Tickets').click(); await page.waitForSelector('.menu');
    assert.equal((await menuLines())[0], '! ' + why);
    await ui.use('anthropic', 'claude-haiku-5-5');                    // as a pull that brings another model would
    assert.equal(await page.evaluate(() => !!document.querySelector('#modes .pill.is-off')), false, 'no pill is greyed out now');
    await lineOf('Notes').click();
    assert.deepEqual(await S(() => window.__sl.S.connectors.map(k => `${k.name} ${k.on}`)), ['Tickets true', 'Notes true']);
    assert.equal(await pill('Tickets').getAttribute('aria-expanded'), 'true', 'the menu is drawn again at the pill');
    assert.deepEqual((await menuLines()).slice(0, 3), ['Back', 'Tickets', 'Notes']);
    assert.equal(await page.evaluate(() => document.querySelector('.menu').hasAttribute('aria-describedby')), false);
  } finally { await putBack(); }
});

// The menu of a feature may give the reason of its greyed-out pill itself, at its top: the reason is then said once.
test('a menu at a greyed-out pill that gives the same reason itself says it once', async () => {
  await greyed();
  try {
    await S(async why => {
      const { openPillMenu, subMenu } = await import('/app/ui/plusmenu.js');
      const at = [...document.querySelectorAll('#modes .pill-text')].find(b => b.textContent === 'Tickets');
      openPillMenu(() => at, () => why, () => subMenu([{ label: 'Pick a model', run() {} }], { intro: why }));
    }, why);
    assert.deepEqual(await menuLines(), ['! ' + why, 'Back', 'Pick a model']);
  } finally { await putBack(); }
});

/* ---- a menu and the chat it acts on ---- */

// A menu of the message box acts on the chat that is open: the + menu, and the menu of a pill. A new chat (Ctrl+Shift+O)
// or another chat closes it, so that none of its lines can act on the chat that was open: before, the menu stayed, and a
// project picked in it moved the chat that had been open.
test('Ctrl+Shift+O, and another chat, close a menu of the message box that was open', async () => {
  await closeAll();
  await page.click('#newChat'); await ui.say('say: Thyme grows fast.'); await ui.reply(/Thyme grows fast/);
  const first = await S(() => window.__sl.current().id);
  const now = () => page.evaluate(() => ({ menu: !!document.querySelector('.menu'), open: window.__sl.app.currentId }));
  await page.click('#attach'); await page.waitForSelector('.menu');
  await page.keyboard.press('Control+Shift+O');
  assert.deepEqual(await now(), { menu: false, open: null });
  await page.click('#attach'); await page.waitForSelector('.menu');
  await S(id => window.__sl.openChat(id), first);
  assert.deepEqual(await now(), { menu: false, open: first });
});

// The page pulls the settings from the server every 30 s, and a pull that brings settings another device changed can put
// new objects in place of the ones a menu holds (core/sync.js). This does the same at once: another device changes a
// harmless field of the first agent (the server of Release 1 brings no echo of what this page sent itself), and the
// page pulls; it says whether the first agent is a new object then (test/ui/sync-probe.js anew, which asks again while
// sync is busy).
const pullBack = () => probe.anew(app, ui, { list: 'council.agents' });
// A model picked in an agent's menu goes to the agent as the settings hold it now: the menu may have stayed open across a
// pull. Before, the choice went to the old object, which the settings no longer held, while the menu showed it checked.
test('a model picked in an agent’s menu after a sync pull is the model of that agent', async () => {
  await closeAll();
  const agent = await S(() => window.__sl.S.council.agents[0].name);
  try {
    await page.click('#attach'); await lineOf('Multi-agent').click(); await lineOf(agent).click();
    assert.equal(await pullBack(), true, 'the pull put new agents in the settings');
    await lineOf('Claude Haiku 5.5').click();
    assert.equal(await S(() => window.__sl.S.council.agents[0].model), 'anthropic::claude-haiku-5-5');
    assert.equal(await lineOf('Claude Haiku 5.5').getAttribute('aria-checked'), 'true');
  } finally { await closeAll(); await S(() => { const sl = window.__sl; sl.S.council.agents[0].model = ''; sl.saveSettings(); }); }
});

// The project Kitchen, and a new chat with a reply, in no project, open and sent up: + › Move to project open on it, with
// the chat that was open then kept aside (window.__menuChat). Gives the id of the chat. (Changed on purpose, IMPROVE4
// gui-6: with a chat open the line of + reads Move to project, and the toast Moved to, as in the chat's own menu.)
async function projectMenuOn(words) {
  await closeAll();
  await S(() => { const sl = window.__sl; if (!sl.projects.some(p => p.id === 'p-kitchen')) { sl.projects.push({ id: 'p-kitchen', name: 'Kitchen', instructions: '' }); sl.saveProjects(); sl.renderAll(); } });
  await page.click('#newChat'); await ui.say('say: ' + words); await ui.reply(new RegExp(words));
  const id = await S(async () => { const sl = window.__sl; await sl.sync.push(); window.__menuChat = sl.current(); return sl.current().id; });
  await page.click('#attach'); await lineOf('Move to project').click(); await lineOf('Kitchen').waitFor();
  return id;
}
// A project picked in + › Move to project goes to the chat as it is kept when it is picked. While the menu is open, a
// pull can put a new copy of the open chat in its place: one that another device changed (renamed, here), or the copy
// this device sent (the pull after the push that follows each reply does that). Before, the project went to the copy
// that was open when the menu opened, so the chat as kept had none, while the toast said that it was added.
test('a project picked after a sync pull goes to the chat as it is kept now', async () => {
  const id = await projectMenuOn('Roses need sun.');
  // Another device renames the chat, later than anything changed here, and the pull brings that copy. A copy that this
  // device sends meanwhile can come back first, so the renamed one goes again until the pull has taken it.
  const renamed = await S(() => ({ ...JSON.parse(JSON.stringify(window.__sl.current())), title: 'Roses, as named on the phone', updatedAt: Date.now() + 1000 }));
  for (let i = 0; i < 20 && await S(() => window.__sl.current().title !== 'Roses, as named on the phone'); i++) {
    await phone().put(renamed);
    await S(async () => { await window.__sl.sync.pull(); await new Promise(r => setTimeout(r, 200)); });
  }
  assert.deepEqual(await S(() => [window.__sl.current() !== window.__menuChat, window.__sl.current().title]), [true, 'Roses, as named on the phone'],
    'the pull put the renamed chat in place of the one that was open');
  assert.equal(await page.evaluate(() => !!document.querySelector('.menu')), true, 'the menu is still open');
  await lineOf('Kitchen').click();
  assert.deepEqual(await S(id => { const c = window.__sl.chats.find(x => x.id === id); return [c.title, c.projectId]; }, id), ['Roses, as named on the phone', 'p-kitchen']);
  assert.equal(await toastText(), 'Moved to Kitchen');
});

// The open chat deleted on another device while + › Move to project is open: the pull takes it away, and a project
// picked then says so and moves nothing. Before, the toast said that the chat was added, and no chat was.
test('a project picked for a chat that another device deleted meanwhile says so', async () => {
  const id = await projectMenuOn('Tulips come back.');
  const inKitchen = () => S(() => window.__sl.chats.filter(c => c.projectId === 'p-kitchen').map(c => c.id));
  const before = await inKitchen();
  // Another device deletes the chat. A copy that this device sends meanwhile (with the name it gave the chat) brings it
  // back on the server, so the delete goes again until the pull has taken the chat away.
  for (let i = 0; i < 20 && await S(id => window.__sl.chats.some(c => c.id === id), id); i++) {
    await phone().del(id);
    await S(async () => { await window.__sl.sync.pull(); await new Promise(r => setTimeout(r, 200)); });
  }
  assert.deepEqual(await page.evaluate(id => ({ kept: window.__sl.chats.some(c => c.id === id), open: window.__sl.app.currentId, menu: !!document.querySelector('.menu') }), id),
    { kept: false, open: null, menu: true });
  await lineOf('Kitchen').click();
  assert.equal(await toastText(), 'This chat was deleted on another device, so it was not added to Kitchen');
  assert.deepEqual(await inKitchen(), before);
  assert.equal(await S(() => window.__sl.app.draftProject || null), null, 'nor does the next chat go there');
});

/* ---- a menu while the page under it scrolls ---- */

// Where the open menu stands from the button the selector finds, or null when no menu is open; offset: from the ⋯ of a
// row, by the name of the row.
const offsetFrom = selector => page.evaluate(s => {
  const m = document.querySelector('.menu'), b = document.querySelector(s).getBoundingClientRect();
  if (!m) return null;
  const r = m.getBoundingClientRect(); return { x: Math.round(r.left - b.left), y: Math.round(r.top - b.top) };
}, selector);
const offset = name => offsetFrom(`[aria-label="Options for ${name}"]`);
// Turns the wheel over the page of Settings, beside the menu, and waits until the page has stopped scrolling: the wheel
// scrolls it smoothly, after the wheel event itself has been handled.
async function wheel(dy) {
  const box = await page.evaluate(() => { const r = document.getElementById('setBody').getBoundingClientRect(); return { x: r.left + 24, y: r.top + r.height / 2 }; });
  const from = await page.evaluate(() => document.getElementById('setBody').scrollTop);
  await page.mouse.move(box.x, box.y); await page.mouse.wheel(0, dy);
  await page.waitForFunction(f => document.getElementById('setBody').scrollTop !== f, from);
  for (let was = -1, i = 0; i < 50; i++) { const now = await page.evaluate(() => document.getElementById('setBody').scrollTop); if (now === was) return; was = now; await sleep(120); }
}
// Where the focus is: 'menu' for a line of the open menu, else the id of what has it ('BODY' for the top of the page).
const focusNow = () => page.evaluate(() => { const a = document.activeElement; return a.closest('.menu') ? 'menu' : a === document.body ? 'BODY' : a.id || a.tagName; });

// A sync that brings settings fills the open page of Settings again, the box with the button of an open menu too: the
// pull after each change made here does that, and the pull of a change made on another device. The ⋯ drawn in place of
// the one the menu opened at is the button of the menu from then on: the menu follows it when the page scrolls, it says
// that its menu is open, Esc gives the focus to it, and a click on it closes the menu. Before, the first turn of the
// wheel closed the menu and the focus fell to the top of the page, where the next Esc closed Settings.
test('a row’s menu in Settings stays with its ⋯ when a sync draws the row anew', async () => {
  await closeAll();
  const tz = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  await api('PUT', '/tasks', { tasks: Array.from({ length: 30 }, (_, i) => ({ id: 'task-' + i, title: 'Water the plants ' + i, prompt: 'say: Done.', time: '08:00',
    repeat: 'daily', tz, provider: 'anthropic', model: 'claude-sonnet-5', web: false, enabled: false })) });
  await S(() => window.__sl.openTasks()); await page.waitForSelector('#taskOpts-task-6');
  const name = 'Water the plants 6', more = '#taskOpts-task-6';
  // Opens the menu of the row and has the page fill the row anew under it, as a sync does; says where the menu stood.
  const openThenSync = async () => {
    await page.locator(more).evaluate(b => b.scrollIntoView({ block: 'center' }));
    await page.click(more); await page.waitForSelector('.menu');
    const at = await offset(name);
    await page.evaluate(s => { window.__menuBtn = document.querySelector(s); }, more);
    assert.equal(await pullBack(), true, 'the pull put new settings in place');
    await page.waitForFunction(s => !window.__menuBtn.isConnected && !!document.querySelector(s), more);
    assert.equal(await focusNow(), 'menu', 'the menu is open, with the focus in it');
    return at;
  };
  const at = await openThenSync();
  await wheel(120);
  assert.deepEqual(await offset(name), at, 'the menu stands where it stood next to the ⋯');
  assert.equal(await focusNow(), 'menu');
  assert.equal(await page.getAttribute(more, 'aria-expanded'), 'true', 'the ⋯ says that its menu is open');
  await page.keyboard.press('Escape');
  assert.deepEqual([await focusNow(), await page.evaluate(() => !!document.querySelector('.menu')), await page.evaluate(() => document.getElementById('settings').open)],
    ['taskOpts-task-6', false, true], 'Esc closes the menu only, with the focus on the ⋯');
  await openThenSync();
  await page.click(more);
  assert.equal(await page.evaluate(() => !!document.querySelector('.menu')), false, 'a click on the ⋯ closes its menu');
  assert.equal(await page.getAttribute(more, 'aria-expanded'), 'false');
});

// The Download reply of the first reply in the chat (document.querySelector, too, finds the first one).
const download = '#thread button[aria-haspopup="menu"]';
// A chat with a long reply and a short one after it, scrolled so that the Download reply of the long one stands in the
// middle; that menu open, and the chat drawn anew under it (as a reply that streams or ends does, and a pull that brings
// news), then scrolled up a little, which leaves that button in sight. Gives where the menu stood from its button before.
async function downloadMenuDrawnAnew() {
  await closeAll();
  await page.click('#newChat');
  await ui.say('say: ' + Array.from({ length: 30 }, (_, i) => `Note ${i + 1}: basil wants sun, water and a warm windowsill.`).join('\n\n')); await ui.reply(/Note 30:/);
  await ui.say('say: Basil it is, then.'); await ui.reply(/Basil it is/);
  await page.locator(download).first().evaluate(b => b.scrollIntoView({ block: 'center' }));
  await page.locator(download).first().click(); await page.waitForSelector('.menu');
  const at = await offsetFrom(download);
  await page.evaluate(s => { window.__menuBtn = document.querySelector(s); }, download);
  await S(async () => (await import('/app/ui/thread.js')).renderThread());     // drawn whole: renderAll keeps a message that did not change
  assert.equal(await page.evaluate(() => window.__menuBtn.isConnected), false, 'the chat was drawn anew');
  const top = await page.evaluate(() => document.getElementById('scroll').scrollTop);
  await page.evaluate(() => { document.getElementById('scroll').scrollTop -= 60; });
  await page.waitForFunction(t => document.getElementById('scroll').scrollTop !== t, top); await sleep(300);
  return at;
}
// The menu of a reply whose chat is drawn anew stays open, with the focus in it, also when the chat scrolls. Before, the
// first scroll closed it, and the focus fell to the top of the page.
test('the Download menu of a reply stays open, with the focus, when the chat is drawn anew and scrolls', async () => {
  await downloadMenuDrawnAnew();
  assert.deepEqual([await page.evaluate(() => !!document.querySelector('.menu')), await focusNow()], [true, 'menu']);
  await closeAll();
});
// The Download reply drawn anew is the button of the menu from then on, as a ⋯ in Settings is: the menu follows it, and
// Esc gives the focus to it.
test('the Download menu of a reply follows its button when the chat is drawn anew', async () => {
  const at = await downloadMenuDrawnAnew();
  assert.deepEqual(await offsetFrom(download), at, 'the menu stands where it stood next to Download reply');
  await page.keyboard.press('Escape');
  assert.deepEqual(await page.evaluate(s => [!!document.querySelector('.menu'), document.activeElement === document.querySelector(s)], download), [false, true]);
});
// Settings › Passwords & keys with keys and saved passwords, as a person has them: a saved password's ⋯ menu follows its
// row while the page scrolls under it, and closes once the row's ⋯ is out of sight, with the focus back on that ⋯ (Tab
// goes on from there). Before, the menu stayed where it opened and lay over the rows that scrolled under it.
test('a row’s menu in Settings follows its row when the page scrolls, and closes once the row is out of sight', async () => {
  await closeAll();
  await S(() => { const s = window.__sl.S; s.keys.openai = 'sk-test-openai-made-up-a1b2'; s.localKey = 'local-made-up-key-e5f6'; window.__sl.saveSettings(); });
  await S(() => window.__sl.openSettingsTab('vault')); await page.waitForSelector('#setPasswords .set-section');
  await page.click('#vaultEncrypt'); await page.waitForSelector('#editor[open]');
  await page.fill('#ed-p1', 'correct horse battery staple'); await page.fill('#ed-p2', 'correct horse battery staple');
  await page.click('#edSave');
  // A chat deleted before (by another device) is kept readable in the server's trash: turning encryption on says it
  // removes it, and asks first (ui/lock.js, SYNC-DESIGN 6.4).
  await page.waitForFunction(() => document.getElementById('confirm').open || !!document.getElementById('vaultAdd'), null, { timeout: 20000 });
  if (await page.evaluate(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Turn encryption on?')) await page.click('#cfYes');
  await page.waitForSelector('#vaultAdd');
  await S(async () => {
    const P = await import('/app/core/passwords.js');
    for (let i = 1; i <= 20; i++) { const n = String(i).padStart(2, '0'); P.putItem({ kind: 'login', name: `shop${n}.example.com`, url: `https://shop${n}.example.com`, user: `alex${n}@example.com`, pass: `zq-made-up-pass-${n}` }); }
    window.__sl.refreshPart('setPasswords');
  });
  const name = 'shop03.example.com', more = page.getByRole('button', { name: `Options for ${name}`, exact: true });
  await more.evaluate(b => b.scrollIntoView({ block: 'center' }));
  await more.click(); await page.waitForSelector('.menu');
  const at = await offset(name);
  assert.ok(at && at.y > 0, 'the menu opens under the ⋯ of its row');

  await wheel(120);
  assert.deepEqual(await offset(name), at, 'the menu stands where it stood next to its ⋯');

  const out = await more.evaluate(b => Math.ceil(b.getBoundingClientRect().bottom - document.getElementById('setBody').getBoundingClientRect().top) + 40);
  await wheel(out);
  assert.equal(await more.evaluate(b => b.getBoundingClientRect().bottom < document.getElementById('setBody').getBoundingClientRect().top), true, 'the ⋯ is out of sight');
  assert.deepEqual(await page.evaluate(() => ({ menu: !!document.querySelector('.menu'), focus: document.activeElement.getAttribute('aria-label') })),
    { menu: false, focus: `Options for ${name}` });
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []); });
