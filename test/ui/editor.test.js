'use strict';
// The editor dialog that features open for a form (a project, a prompt, a task, an environment): the form and its
// keys, a message from a check under its field, the question before what was typed is lost, Delete that asks first,
// the kinds of field (days, password, fold), actions under the title, and the focus once the editor closes.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => { app = await stack(); ui = await open(app); page = ui.page; });
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });
// A test that failed halfway leaves nothing open for the next one.
beforeEach(async () => {
  await page.evaluate(() => {
    if (document.getElementById('confirm').open) document.getElementById('cfNo').click();
    for (const id of ['editor', 'settings']) { const d = document.getElementById(id); if (d.open) d.close(); }
  });
});

// The editor, opened in the page with the options that options(log) gives; what its callbacks do is kept in log
// (window.__ed). The tests import the page's own module, the one every feature uses.
async function editor(options) {
  await page.evaluate(async src => {
    const { openEditor } = await import('/app/ui/editor.js'), { confirmDialog } = await import('/app/ui/toast.js');
    const log = window.__ed = { saved: [], deleted: 0 };
    openEditor(new Function('log', 'confirmDialog', `return (${src})(log, confirmDialog);`)(log, confirmDialog));
  }, options.toString());
  await page.waitForSelector('#editor[open]');
}
const log = () => page.evaluate(() => window.__ed);
const isOpen = id => page.evaluate(x => document.getElementById(x).open, id);
const closed = () => page.waitForFunction(() => !document.getElementById('editor').open);
const focused = () => page.evaluate(() => document.activeElement && document.activeElement.id);
const line = () => page.textContent('#edBody [role=alert]');
const question = () => page.evaluate(() => ({ title: document.getElementById('cfTitle').textContent, text: document.getElementById('cfText').textContent,
  yes: document.getElementById('cfYes').textContent, no: document.getElementById('cfNo').textContent }));
const PLANT = log => ({ title: 'Plant', saveLabel: 'Save plant', values: { name: 'Fern' },
  fields: [{ id: 'name', label: 'Name' }, { id: 'about', label: 'About it', type: 'textarea' }], onSave: v => { log.saved.push(v); } });

test('Enter in a one-line field saves, Ctrl+Enter saves from a text area', async () => {
  await editor(PLANT);
  // The fields are a form, with Save as its button.
  assert.deepEqual(await page.evaluate(() => { const f = document.getElementById('edForm'), s = document.getElementById('edSave');
    return { inBody: f.parentElement.id, method: f.method, novalidate: f.noValidate, save: s.type, of: s.form && s.form.id, label: s.textContent }; }),
  { inBody: 'edBody', method: 'dialog', novalidate: true, save: 'submit', of: 'edForm', label: 'Save plant' });
  assert.equal(await focused(), 'ed-name');
  await page.fill('#ed-name', 'Moss');
  // In the text area Enter starts a new line.
  await page.focus('#ed-about'); await page.keyboard.type('Green'); await page.keyboard.press('Enter'); await page.keyboard.type('and soft');
  assert.equal(await page.inputValue('#ed-about'), 'Green\nand soft');
  assert.equal(await isOpen('editor'), true);
  await page.focus('#ed-name'); await page.keyboard.press('Enter');
  await closed();
  assert.deepEqual((await log()).saved, [{ name: 'Moss', about: 'Green\nand soft' }]);
  for (const keys of ['Control+Enter', 'Meta+Enter']) {
    await editor(PLANT);
    await page.focus('#ed-about'); await page.keyboard.type('Saved with ' + keys); await page.keyboard.press(keys);
    await closed();
    assert.deepEqual((await log()).saved, [{ name: 'Fern', about: 'Saved with ' + keys }]);
  }
});

test('an error is shown under its field, which gets the focus', async () => {
  await editor(log => ({ title: 'Plant', fields: [{ id: 'name', label: 'Name', help: 'What it is called.' },
    { id: 'more', type: 'fold', label: 'More', fields: [{ id: 'code', label: 'Code' }, { id: 'wild', label: 'Found in the wild', type: 'checkbox' }] }],
  onSave: v => {
    log.saved.push(v);
    if (!v.name) return ['name', 'Give the plant a name.'];
    if (!v.code) return ['code', 'Give the plant a code.'];
    if (v.code === 'plain') return 'A message that is about no field.';
    if (v.code === 'elsewhere') return ['nothere', 'A message about a field that is not in this form.'];
    if (!v.wild) return ['wild', 'Only wild plants here.'];
  } }));
  const mark = id => page.evaluate(x => {
    const n = document.getElementById('ed-' + x), p = document.getElementById(`ed-${x}-err`);
    return { text: p && p.textContent, cls: p && p.className, under: !!p && (p.previousElementSibling === n || p.previousElementSibling === n.closest('label')),
      invalid: n.getAttribute('aria-invalid'), described: n.getAttribute('aria-describedby') };
  }, id);
  await page.click('#edSave');
  assert.deepEqual(await mark('name'), { text: 'Give the plant a name.', cls: 'ed-err', under: true, invalid: 'true', described: 'ed-name-err' });
  assert.equal(await page.evaluate(() => document.getElementById('ed-name-err').nextElementSibling.textContent), 'What it is called.');   // above the help
  assert.equal(await focused(), 'ed-name');
  assert.equal(await line(), '');
  assert.equal(await isOpen('editor'), true);
  // Typing in the field takes its message away.
  await page.keyboard.type('Fern');
  assert.deepEqual(await mark('name'), { text: null, cls: null, under: false, invalid: null, described: null });
  // A field in a fold that is closed: the fold opens.
  assert.equal(await page.evaluate(() => document.getElementById('edf-more').open), false);
  await page.click('#edSave');
  assert.equal(await page.evaluate(() => document.getElementById('edf-more').open), true);
  assert.deepEqual(await mark('code'), { text: 'Give the plant a code.', cls: 'ed-err', under: true, invalid: 'true', described: 'ed-code-err' });
  assert.equal(await focused(), 'ed-code');
  // A message that is a text, or is about a field the form does not have, is in the line under the form.
  await page.fill('#ed-code', 'plain'); await page.click('#edSave');
  assert.equal(await line(), 'A message that is about no field.');
  assert.equal(await page.locator('#edBody .ed-err').count(), 0);
  await page.fill('#ed-code', 'elsewhere'); await page.click('#edSave');
  assert.equal(await line(), 'A message about a field that is not in this form.');
  // A checkbox gets its message under its line.
  await page.fill('#ed-code', 'F1'); await page.click('#edSave');
  assert.equal(await line(), '');
  assert.deepEqual(await mark('wild'), { text: 'Only wild plants here.', cls: 'ed-err', under: true, invalid: 'true', described: 'ed-wild-err' });
  assert.equal(await focused(), 'ed-wild');
  await page.check('#ed-wild'); await page.click('#edSave');
  await closed();
  assert.deepEqual((await log()).saved.pop(), { name: 'Fern', code: 'F1', wild: true });
});

test('Cancel with changes asks first, and Esc on that question keeps the dialog', async () => {
  // Without a change Cancel closes at once, and so do X and Esc.
  for (const how of ['#edCancel', '#edClose', 'Escape']) {
    await editor(PLANT);
    if (how === 'Escape') await page.keyboard.press('Escape'); else await page.click(how);
    await closed();
    assert.equal(await isOpen('confirm'), false);
  }
  // With one, Cancel asks. Esc on the question is Keep editing: the editor stays, with what was typed and the focus.
  await editor(PLANT);
  await page.fill('#ed-name', 'Moss');
  await page.click('#edCancel'); await page.waitForSelector('#confirm[open]');
  assert.deepEqual(await question(), { title: 'Discard your changes?', text: 'What you typed in this dialog is lost.', yes: 'Discard', no: 'Keep editing' });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('confirm').open);
  assert.equal(await isOpen('editor'), true);
  assert.equal(await page.inputValue('#ed-name'), 'Moss');
  assert.equal(await focused(), 'ed-name');
  assert.equal(await page.textContent('#cfNo'), 'Cancel');          // the question's own button name is back for others
  // Esc asks too, also when it is the first key after typing, and Esc again keeps the editor.
  await page.keyboard.press('Escape'); await page.waitForSelector('#confirm[open]');
  assert.equal((await question()).title, 'Discard your changes?');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('confirm').open);
  assert.equal(await isOpen('editor'), true);
  assert.equal(await page.inputValue('#ed-name'), 'Moss');
  // Keep editing does the same; Discard closes the editor without saving.
  await page.click('#edClose'); await page.waitForSelector('#confirm[open]');
  await page.click('#cfNo'); await page.waitForFunction(() => !document.getElementById('confirm').open);
  assert.equal(await isOpen('editor'), true);
  await page.keyboard.press('Escape'); await page.waitForSelector('#confirm[open]');
  await page.click('#cfYes');
  await closed();
  assert.deepEqual((await log()).saved, []);
  // A change typed back is no change.
  await editor(PLANT);
  await page.fill('#ed-name', 'Moss'); await page.fill('#ed-name', 'Fern');
  await page.keyboard.press('Escape');
  await closed();
  assert.equal(await isOpen('confirm'), false);
});

test('Delete waits for its question and closes only when done', async () => {
  const ASKS = log => ({ title: 'Plant', values: { name: 'Fern' }, fields: [{ id: 'name', label: 'Name' }], onSave: () => {},
    onDelete: async () => { if (!(await confirmDialog('Delete “Fern”?', 'It is gone for good.', 'Delete plant'))) return false; log.deleted++; } });
  await editor(ASKS);
  await page.fill('#ed-name', 'Fern changed');
  await page.click('#edDelete'); await page.waitForSelector('#confirm[open]');
  assert.equal((await question()).title, 'Delete “Fern”?');
  assert.equal(await isOpen('editor'), true);                        // the question is asked over the editor
  await page.click('#cfNo'); await page.waitForFunction(() => !document.getElementById('confirm').open);
  assert.equal(await isOpen('editor'), true);
  assert.equal(await page.inputValue('#ed-name'), 'Fern changed');
  assert.equal((await log()).deleted, 0);
  assert.equal(await focused(), 'edDelete');
  await page.click('#edDelete'); await page.waitForSelector('#confirm[open]');
  await page.click('#cfYes');
  await closed();
  assert.equal((await log()).deleted, 1);
  // A Delete that gives nothing closes the editor once it is done, and a second click meanwhile does not delete twice.
  await editor(log => ({ title: 'Plant', fields: [{ id: 'name', label: 'Name' }], onSave: () => {},
    onDelete: async () => { await new Promise(r => setTimeout(r, 400)); log.deleted++; } }));
  await page.click('#edDelete'); await page.click('#edDelete');
  assert.equal(await isOpen('editor'), true);
  await closed();
  assert.equal((await log()).deleted, 1);
  // Without onDelete there is no Delete.
  await editor(PLANT);
  assert.ok(await page.isHidden('#edDelete'));
});

// Save and Delete close the editor at once, but the browser sends its close event, and gives the focus back, only with
// the next frame. When what opened the editor was drawn anew by the save (as Also hide… is, with the panel it is in),
// the focus is still on Save or Delete in the closed dialog until then. A key in that moment (Enter again, from someone
// quick or on a slow device) does not save or delete a second time. The click and the key go to the browser at once,
// and the close event is held until both were handled, so that the key comes in that moment every time: an Enter after
// the close event goes to the button that has the focus back, and opens the editor again, as it should.
test('a key right after Save or Delete does not save or delete again', async () => {
  await page.evaluate(async () => {
    const { openEditor } = await import('/app/ui/editor.js');
    const log = window.__ed = { saved: [], deleted: 0 };
    const box = document.createElement('div'); box.id = 'plantBox'; box.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:5'; document.body.appendChild(box);
    const draw = () => {
      const b = document.createElement('button'); b.id = 'openPlant'; b.type = 'button'; b.textContent = 'Open the plant editor';
      b.onclick = () => openEditor({ title: 'Plant', values: { name: 'Fern' }, fields: [{ id: 'name', label: 'Name' }],
        onSave: v => { log.saved.push(v); draw(); }, onDelete: () => { log.deleted++; draw(); } });
      box.replaceChildren(b);
    };
    draw();
  });
  const cdp = await page.context().newCDPSession(page);
  const key = (type, k, code, vk, text) => cdp.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
  const count = async what => { const l = await log(); return what === 'saved' ? l.saved.length : l.deleted; };
  try {
    for (const [id, what] of [['#edSave', 'saved'], ['#edDelete', 'deleted']]) {
      await page.click('#openPlant'); await page.waitForSelector('#editor[open]');
      await page.fill('#ed-name', 'Moss');
      const had = await count(what);
      // The close event the browser sends for the editor is held (k.letGo lets it go); whether the Enter came before
      // it, the moment this is about, is noted.
      await page.evaluate(() => {
        const d = document.getElementById('editor'), k = window.__key = { closed: false, early: null, letGo: null };
        const hold = e => { if (e.target !== d || !e.isTrusted) return; e.stopImmediatePropagation(); document.removeEventListener('close', hold, true); k.letGo = () => d.dispatchEvent(new Event('close')); };
        document.addEventListener('close', hold, true);
        d.addEventListener('close', () => { k.closed = true; }, { once: true });
        addEventListener('keydown', function first(e) { if (e.key !== 'Enter') return; k.early = !k.closed; removeEventListener('keydown', first, true); }, true);
      });
      const b = await page.locator(id).boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
      await Promise.all([...['mousePressed', 'mouseReleased'].map(type => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })),
        key('rawKeyDown', 'Enter', 'Enter', 13), key('char', 'Enter', 'Enter', 13, '\r'), key('keyUp', 'Enter', 'Enter', 13)]);
      await closed();
      await page.waitForFunction(() => !!window.__key.letGo);                   // the browser sent its close event, which waits
      await page.evaluate(() => window.__key.letGo());
      assert.equal(await page.evaluate(() => window.__key.early), true, `${id}: the Enter came before the close event of the editor`);
      assert.equal(await count(what), had + 1, `${id}, then Enter: ${what} once`);
      await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'openPlant');      // the focus went back to it
    }
  } finally {
    await cdp.detach().catch(() => {});
    await page.evaluate(() => document.getElementById('plantBox').remove());
  }
});

test('days, password and fold: the new kinds of field', async () => {
  await editor(log => ({ title: 'Kinds', values: { days: [1, 3, 5], token: 'zq-fake-token', kept: 'Something' },
    fields: [{ id: 'days', label: 'On these days', type: 'days' }, { id: 'token', label: 'Access token', type: 'password', help: 'Only if the server asks for one.' },
      { id: 'empty', type: 'fold', label: 'More: nothing yet', fields: [{ id: 'extra', label: 'Extra' }] },
      { id: 'full', type: 'fold', label: 'More: with a value', fields: [{ id: 'kept', label: 'Kept' }] }],
    onSave: v => { log.saved.push(v); } }));
  assert.deepEqual(await page.evaluate(() => {
    const g = document.getElementById('ed-days');
    return { cls: g.className, role: g.getAttribute('role'), name: document.getElementById(g.getAttribute('aria-labelledby')).textContent,
      days: [...g.querySelectorAll('label')].map(l => l.textContent), on: [...g.querySelectorAll('input:checked')].map(c => c.parentElement.textContent) };
  }), { cls: 'ed-days', role: 'group', name: 'On these days', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], on: ['Mon', 'Wed', 'Fri'] });
  assert.equal(await focused(), '');                                 // the first field, a day: its box has no id
  assert.equal(await page.evaluate(() => document.activeElement.parentElement.textContent), 'Mon');
  // The password is hidden; Show shows it and Hide hides it again.
  const pass = () => page.evaluate(() => ({ type: document.getElementById('ed-token').type, button: document.querySelector('#edf-token .ed-pass button').textContent,
    box: document.getElementById('ed-token').parentElement.className }));
  assert.deepEqual(await pass(), { type: 'password', button: 'Show', box: 'ed-pass' });
  await page.click('#edf-token .ed-pass button');
  assert.deepEqual(await pass(), { type: 'text', button: 'Hide', box: 'ed-pass' });
  await page.click('#edf-token .ed-pass button');
  assert.deepEqual(await pass(), { type: 'password', button: 'Show', box: 'ed-pass' });
  // A fold is closed while its fields are empty, and open when one of them has a value.
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#edForm details.ed-fold')].map(d => [d.querySelector('summary').textContent, d.open])),
    [['More: nothing yet', false], ['More: with a value', true]]);
  await page.click('#edf-empty summary'); await page.fill('#ed-extra', 'Opened by hand');
  await page.click('#ed-days label:text-is("Sun")'); await page.click('#ed-days label:text-is("Mon")');
  await page.click('#edSave');
  await closed();
  assert.deepEqual((await log()).saved, [{ days: [3, 5, 7], token: 'zq-fake-token', extra: 'Opened by hand', kept: 'Something' }]);
});

test('actions under the title, and the focus goes back to what opened the editor', async () => {
  await page.evaluate(() => {
    const b = document.createElement('button'); b.id = 'openPlant'; b.type = 'button'; b.textContent = 'Open the plant editor';
    b.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:5'; document.body.appendChild(b);
  });
  const opened = async () => {
    await page.evaluate(() => {
      const b = document.getElementById('openPlant');
      b.onclick = async () => {
        const { openEditor } = await import('/app/ui/editor.js');
        openEditor({ title: 'Plant', values: { name: 'Fern' }, fields: [{ id: 'name', label: 'Name' }], onSave: () => {}, actionsAt: 'top',
          actions: [['Check', (close, ed) => ed.say(ed.changed() ? 'Changed since it opened.' : 'As it was.')], ['Close it', close => close()]] });
      };
    });
    await page.click('#openPlant'); await page.waitForSelector('#editor[open]');
  };
  await opened();
  assert.deepEqual(await page.evaluate(() => [...document.getElementById('edBody').children].map(n => n.tagName + (n.className ? '.' + n.className.replace(/ /g, '.') : ''))),
    ['DIV.ed-acts', 'P.key-status.bad', 'FORM']);
  await page.click('#edBody .ed-acts button:text-is("Check")');
  assert.equal(await line(), 'As it was.');
  await page.fill('#ed-name', 'Moss');
  await page.click('#edBody .ed-acts button:text-is("Check")');
  assert.equal(await line(), 'Changed since it opened.');
  await page.click('#edBody .ed-acts button:text-is("Close it")');
  await closed();
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'openPlant');
  // So do Save, and Esc.
  await opened(); await page.click('#edSave'); await closed();
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'openPlant');
  await opened(); await page.keyboard.press('Escape'); await closed();
  await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'openPlant');
  await page.evaluate(() => document.getElementById('openPlant').remove());
});

test('Delete that took the last row of the list under the editor: the focus goes to the first control of that list', async () => {
  // A list in a dialog of its own, as Settings has them: Delete draws it anew while the editor is still open, and it is
  // drawn again once the editor has closed. The Edit that opened the editor is gone then.
  await page.evaluate(async () => {
    const { openEditor } = await import('/app/ui/editor.js');
    const box = document.createElement('dialog'); box.id = 'plantBox'; box.innerHTML = '<div id="plantList"></div>'; document.body.appendChild(box);
    const plants = ['Fern', 'Moss'];
    const draw = () => {
      const list = document.getElementById('plantList'); list.textContent = '';
      plants.forEach(name => {
        const row = document.createElement('div'), b = document.createElement('b'), edit = document.createElement('button');
        b.textContent = name; edit.type = 'button'; edit.textContent = 'Edit';
        edit.onclick = () => openEditor({ title: 'Plant', values: { name }, fields: [{ id: 'name', label: 'Name' }], onSave: () => {},
          onDelete: () => { plants.splice(plants.indexOf(name), 1); draw(); } });
        row.append(b, edit); list.appendChild(row);
      });
      const add = document.createElement('button'); add.type = 'button'; add.textContent = 'New plant'; list.appendChild(add);
    };
    window.__redraw = () => { if (box.open) setTimeout(draw, 0); };
    document.getElementById('editor').addEventListener('close', window.__redraw);
    draw(); box.showModal();
  });
  // What has the focus: a button, with the plant of its row.
  const on = () => page.evaluate(() => { const a = document.activeElement, r = a.closest('#plantList > div'); return a === document.body ? 'nothing' : a.textContent + (r ? ' of ' + r.querySelector('b').textContent : ''); });
  const stays = async want => {
    await page.waitForFunction(w => { const a = document.activeElement, r = a.closest('#plantList > div'); return a.textContent + (r ? ' of ' + r.querySelector('b').textContent : '') === w; }, want, { timeout: 3000 })
      .catch(() => {});                                                // the assertion below says where the focus is instead
    await sleep(400);                                                  // the list has been drawn again for the close
    assert.equal(await on(), want);
  };
  const remove = async name => {
    await page.locator('#plantList div', { hasText: name }).locator('button', { hasText: /^Edit$/ }).click(); await page.waitForSelector('#editor[open]');
    await page.click('#edDelete'); await closed();
  };
  try {
    // With a row left, its Edit takes the place of the one that went.
    await remove('Moss');
    await stays('Edit of Fern');
    // The last one: the first control of the list.
    await remove('Fern');
    await stays('New plant');
    assert.equal(await isOpen('plantBox'), true);                       // the editor closed alone
  } finally {
    await page.evaluate(() => {
      document.getElementById('editor').removeEventListener('close', window.__redraw);
      const box = document.getElementById('plantBox'); if (box.open) box.close(); box.remove();
    });
  }
});

test('the page logged no errors', () => { assert.deepEqual(ui.errors, []); });
