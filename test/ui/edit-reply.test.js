'use strict';
// IMPROVE5 note 18 (ideas-5): Edit reply, under the last reply of a chat. The person puts their own version of the reply
// in its place (ui/versions.js editReply): a box 'Edit the reply' with the reply's Markdown, Cancel and Save (Enter makes a
// new line, Ctrl+Enter saves, Esc cancels). Saved, the reply shows their version with 'Edited by you' under it, its
// original is version 1 of the switch under it ('< 2/2 >'), the toast 'Reply edited' has Undo, and the next message sends
// their version to the model. An empty Save says why it did nothing; a saved password or key in the text asks first. Only
// the last reply has it, and none while a reply is being written. After a reload the edit and its mark are there.
// With a Sleutel of its own (see lib.js), on the shared runner as the other browser tests:
//   SLEUTEL_RUNNER_URL=... SLEUTEL_RUNNER_TOKEN=... node --test --test-concurrency=1 test/ui/edit-reply.test.js
// Seen failing on the base (018f304): no reply had Edit reply (the probe PROBE-C of the review of 1b71d6a lists the row:
// Copy reply, Read aloud, Open in canvas, Download reply, Branch from here, Retry, Delete reply).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');

let app, ui, page;
before(async () => {
  app = await stack();
  ui = await open(app); page = ui.page;
  await ui.use('anthropic', 'claude-sonnet-5');
  await ui.sl(() => { const S = window.__sl.S; S.autoTitle = false; window.__sl.saveSettings(); });
});
after(async () => { if (ui) await ui.close(); if (app) await app.stop(); await done(); });

async function until(what, see, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await see(); if (v) return v; if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`); await sleep(100); }
}
const chats = () => app.model.requests.filter(r => r.body.stream);
const lastReply = () => page.locator('#thread > .msg-assistant').last();
const editBox = () => page.locator('#thread > .edit-box');
const focused = () => page.evaluate(() => { const a = document.activeElement, m = a && a.closest('#thread > *'); return { label: a && a.getAttribute('aria-label'), at: m ? [...m.parentNode.children].indexOf(m) : -1 }; });
const toastText = () => page.evaluate(() => { const t = document.getElementById('toast'); return t && t.classList.contains('is-on') ? (t.querySelector('.toast-text') || t).textContent : ''; });
const replyText = loc => loc.locator('.prose').innerText();
// The text of the replies the model got with the last request.
const sentReplies = () => {
  const msgs = chats().pop().body.messages.filter(m => m.role === 'assistant');
  return msgs.map(m => (typeof m.content === 'string' ? m.content : m.content.map(p => p.text || '').join(''))).join('\n');
};
async function newChat(say, re) {
  await page.click('#newChat');
  await ui.say(say);
  await ui.reply(re);
}

test('Edit reply puts your version in place of the last reply, keeps the original one click away, and the next message sends it', async () => {
  await newChat('say: The capital is **Lyon**.', /Lyon/);
  const b = lastReply().getByRole('button', { name: 'Edit reply' });
  assert.equal(await b.getAttribute('title'), 'Edit this reply: the next message sends your version');
  // In the row after Copy reply, and the mark of an edit stands before the usage note.
  assert.deepEqual((await lastReply().locator(':scope > .msg-actions > button').evaluateAll(bs => bs.map(x => x.getAttribute('aria-label') || x.textContent.trim()))).slice(0, 2), ['Copy reply', 'Edit reply']);
  await b.click();
  const ta = editBox().getByRole('textbox', { name: 'Edit the reply' });
  assert.equal(await ta.inputValue(), 'The capital is **Lyon**.', 'the box holds the Markdown of the reply');
  assert.equal(await ta.evaluate(t => document.activeElement === t), true);
  assert.equal(await page.locator('#thread > .msg-assistant').count(), 0, 'the box stands in the place of the reply');
  // Enter makes a new line (two make a paragraph); Ctrl+Enter saves.
  await ta.fill('The capital is **Paris**.');
  await ta.press('End'); await ta.press('Enter'); await ta.press('Enter'); await ta.type('It is on the Seine.');
  assert.equal(await ta.inputValue(), 'The capital is **Paris**.\n\nIt is on the Seine.');
  await ta.press('Control+Enter');
  await until('the box to close', async () => (await editBox().count()) === 0);
  assert.deepEqual(await lastReply().locator('.prose p').allInnerTexts(), ['The capital is Paris.', 'It is on the Seine.']);
  assert.equal(await lastReply().locator('.prose strong').innerText(), 'Paris', 'drawn as Markdown');
  assert.equal(await lastReply().locator('.edited-note').textContent(), 'Edited by you');
  const kinds = await lastReply().locator(':scope > .msg-actions').evaluate(r => [...r.children].map(c => c.className));
  assert.deepEqual(kinds.slice(kinds.indexOf('edited-note')), kinds.includes('usage') ? ['edited-note', 'usage'] : ['edited-note'], 'the mark stands last, before the usage note');
  assert.equal(await lastReply().locator('.ver span').textContent(), '2/2');
  assert.deepEqual(await focused(), { label: 'Edit reply', at: 1 }, 'the focus is on Edit reply of the reply shown');
  assert.equal(await toastText(), 'Reply edited');
  assert.equal(await page.locator('#toast .toast-undo').innerText(), 'Undo');
  const m = await ui.sl(() => { const x = window.__sl.current().messages[1]; return { edited: typeof x.edited, vi: x.vi, n: x.versions.length, first: x.versions[0][0].content[0].text, firstEdited: 'edited' in x.versions[0][0] }; });
  assert.deepEqual(m, { edited: 'number', vi: 1, n: 2, first: 'The capital is **Lyon**.', firstEdited: false });
  // The next message sends the edited reply, not the original.
  await ui.say('say: and the river?');
  await ui.reply(/and the river/);
  const sent = sentReplies();
  assert.ok(sent.includes('The capital is **Paris**.\n\nIt is on the Seine.') && !sent.includes('Lyon'), sent);
  // The original is one click away: Previous version shows it, without the mark.
  const edited = page.locator('#thread > .msg-assistant').first();
  assert.equal(await edited.getByRole('button', { name: 'Edit reply' }).count(), 0, 'a reply that is no longer the last has no Edit reply');
  assert.equal(await page.locator('#thread').getByRole('button', { name: 'Edit reply' }).count(), 1, 'only the last reply has it');
  await edited.getByRole('button', { name: 'Previous version' }).click();
  await until('the original shown', async () => /Lyon/.test(await replyText(page.locator('#thread > .msg-assistant').first())));
  assert.equal(await page.locator('#thread > .msg-assistant').first().locator('.edited-note').count(), 0);
  assert.equal(await page.locator('#thread > .msg-assistant').count(), 1, 'the original version ends the chat, as after Retry');
  await page.locator('#thread > .msg-assistant').first().getByRole('button', { name: 'Next version' }).click();
  await until('the edit shown again', async () => (await page.locator('#thread > .msg-assistant').count()) === 2);
  // After a reload the edit and its mark are there.
  const id = await ui.sl(() => window.__sl.app.currentId);
  await ui.reload();
  await ui.sl(id => window.__sl.openChat(id), id);
  await until('the chat after the reload', async () => (await page.locator('#thread > .msg-assistant').count()) === 2);
  const first = page.locator('#thread > .msg-assistant').first();
  assert.deepEqual(await first.locator('.prose p').allInnerTexts(), ['The capital is Paris.', 'It is on the Seine.']);
  assert.equal(await first.locator('.edited-note').textContent(), 'Edited by you');
  assert.equal(await first.locator('.ver span').textContent(), '2/2');
});

test('Undo puts the reply back as it was, with no other version', async () => {
  await newChat('say: The sky is green.', /green/);
  await lastReply().getByRole('button', { name: 'Edit reply' }).click();
  await editBox().getByRole('textbox', { name: 'Edit the reply' }).fill('The sky is blue.');
  await editBox().getByRole('button', { name: 'Save' }).click();
  await until('the edit', async () => /blue/.test(await replyText(lastReply())));
  await page.locator('#toast .toast-undo').click();
  await until('the original back', async () => /green/.test(await replyText(lastReply())));
  assert.equal(await lastReply().locator('.ver').count(), 0, 'one version only');
  assert.equal(await lastReply().locator('.edited-note').count(), 0);
  assert.deepEqual(await ui.sl(() => { const x = window.__sl.current().messages[1]; return [x.content[0].text, 'versions' in x, 'edited' in x]; }), ['The sky is green.', false, false]);
  assert.deepEqual(await focused(), { label: 'Edit reply', at: 1 });
  // Once something was added to the chat, Undo leaves the chat as it is and says so.
  await lastReply().getByRole('button', { name: 'Edit reply' }).click();
  await editBox().getByRole('textbox', { name: 'Edit the reply' }).fill('The sky is grey.');
  await editBox().getByRole('button', { name: 'Save' }).click();
  await until('the edit', async () => /grey/.test(await replyText(lastReply())));
  await ui.say('say: and at night?');
  await ui.reply(/and at night/);
  await page.locator('#toast .toast-undo').click();
  await until('the words of Undo', async () => (await toastText()) === 'The chat changed meanwhile, so the reply could not be put back as it was.');
  assert.deepEqual(await ui.sl(() => window.__sl.current().messages.map(m => m.content[0].text)), ['say: The sky is green.', 'The sky is grey.', 'say: and at night?', 'and at night?']);
});

test('Esc and Cancel keep the reply, an empty Save says why, the same text closes the box, and a key in the text asks first', async () => {
  await newChat('say: Tea is best hot.', /Tea is best hot/);
  const open = async () => { await lastReply().getByRole('button', { name: 'Edit reply' }).click(); return editBox().getByRole('textbox', { name: 'Edit the reply' }); };
  let ta = await open();
  await ta.fill('Tea is best cold.');
  await ta.press('Escape');
  assert.equal(await editBox().count(), 0);
  assert.equal(await replyText(lastReply()), 'Tea is best hot.');
  assert.deepEqual(await focused(), { label: 'Edit reply', at: 1 });
  ta = await open();
  await ta.fill('Tea is best iced.');
  await editBox().getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await replyText(lastReply()), 'Tea is best hot.');
  assert.deepEqual(await focused(), { label: 'Edit reply', at: 1 });
  // An empty box: nothing is saved, and the line above the box says why.
  ta = await open();
  assert.equal(await ta.getAttribute('aria-describedby'), await editBox().locator('.edit-note').getAttribute('id'));
  await ta.fill('   ');
  await editBox().getByRole('button', { name: 'Save' }).click();
  assert.equal(await editBox().locator('.edit-note').textContent(), 'A reply needs some text. Cancel keeps it as it was.');
  assert.equal(await editBox().count(), 1);
  // The same text closes the box and changes nothing.
  await ta.fill('Tea is best hot.');
  await editBox().getByRole('button', { name: 'Save' }).click();
  assert.equal(await editBox().count(), 0);
  assert.equal(await lastReply().locator('.ver').count(), 0);
  assert.equal(await lastReply().locator('.edited-note').count(), 0);
  // A key Sleutel uses in the text asks first, as the box of a question does; Cancel of the question keeps the box.
  const KEY = ['sk', 'test', 'edit', 'made', 'up', 'key'].join('-');
  await ui.sl(k => { window.__sl.S.keys.openai = k; window.__sl.saveSettings(); }, KEY);
  try {
    ta = await open();
    await ta.fill(`Tea is best hot. My key is ${KEY}.`);
    await editBox().getByRole('button', { name: 'Save' }).click();
    await page.waitForSelector('#confirm[open]');
    // Changed on purpose by the fix round of IMPROVE5 step 4 (check-person, nit): Save sends nothing, so the question
    // says where the text goes and when, and its button saves (chat/send.js mayGoOut with the words of ui/versions.js).
    assert.deepEqual([await page.locator('#cfTitle').innerText(), await page.locator('#cfText').innerText(), await page.locator('#cfYes').innerText()],
      ['Keep a key in this reply?', 'This reply holds one of the keys Sleutel uses. It goes to Anthropic, an AI service, with your next message.', 'Save anyway']);
    await page.click('#cfNo');
    await page.waitForFunction(() => !document.getElementById('confirm').open);
    assert.equal(await editBox().count(), 1, 'the box stays');
    await editBox().getByRole('button', { name: 'Cancel' }).click();
    assert.equal(await replyText(lastReply()), 'Tea is best hot.');
    assert.deepEqual(await ui.sl(() => window.__sl.current().messages[1].content[0].text), 'Tea is best hot.');
  } finally { await ui.sl(() => { delete window.__sl.S.keys.openai; window.__sl.saveSettings(); }); }
});

test('no reply has Edit reply while a reply is written, nor an earlier reply, nor a reply in the making', async () => {
  await newChat('say: First answer.', /First answer/);
  assert.equal(await page.locator('#thread').getByRole('button', { name: 'Edit reply' }).count(), 1);
  const other = await ui.sl(() => window.__sl.app.currentId);
  // A slow reply in a chat of its own: while it is written, the chat that was left shows no Edit reply.
  await page.click('#newChat');
  await ui.say('slow: one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty');
  await page.waitForFunction(() => document.getElementById('send').getAttribute('aria-label') === 'Stop reply');
  assert.equal(await page.locator('#thread').getByRole('button', { name: 'Edit reply' }).count(), 0, 'none under a reply in the making');
  await ui.sl(id => window.__sl.openChat(id), other);
  await until('the chat that was left', async () => /First answer/.test(await page.locator('#thread').innerText()));
  const during = await page.locator('#thread').getByRole('button', { name: 'Edit reply' }).count();
  // Once that reply ended (it goes on in its own chat), the last reply here has Edit reply again, without a redraw asked for.
  await until('the reply to end', () => ui.sl(() => !window.__sl.app.streaming), 60000);
  await until('Edit reply back', async () => (await page.locator('#thread').getByRole('button', { name: 'Edit reply' }).count()) === 1);
  assert.equal(during, 0, 'no Edit reply while a reply was written');
});

test('the reply to a step of a work plan has no Edit reply, and a question after it gives it back', async () => {
  const id = await ui.sl(() => {
    const s = window.__sl, id = 'c-plan-' + Date.now(), t = Date.now();
    s.app.chats.unshift({ id, title: 'A plan', createdAt: t, updatedAt: t, messages: [
      { role: 'user', planStep: 1, content: [{ type: 'text', text: 'Step 1: list the rivers' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'The Seine and the Loire.' }] }] });
    s.openChat(id);
    return id;
  });
  await until('the plan chat', async () => /Loire/.test(await page.locator('#thread').innerText()));
  assert.equal(await page.locator('#thread').getByRole('button', { name: 'Edit reply' }).count(), 0);
  assert.equal(await ui.sl(() => window.__sl.app.currentId), id);
  await ui.say('say: and the Rhône.');
  await ui.reply(/and the Rhône/);
  assert.equal(await lastReply().getByRole('button', { name: 'Edit reply' }).count(), 1);
});

// IMPROVE5 step 4 fix round (check-person, should): the box of Edit reply is kept as the box of a question is, while the
// reply it was opened on stands in its place, also after the chat went on. A message sent from the message box while the
// box is open with a typed edit took the box away with the edit in it, without a word, and the line that says the reply
// is no longer the last one could never be seen. Seen failing on the branch: after the reply, no box (boxes 0).
test('a message sent while Edit reply is open keeps the box and what was typed in it, and its Save says the chat went on', async () => {
  await newChat('say: The answer is forty-one.', /forty-one/);
  await lastReply().getByRole('button', { name: 'Edit reply' }).click();
  const ta = editBox().getByRole('textbox', { name: 'Edit the reply' });
  await ta.fill('The answer is forty-two. I checked it twice.');
  await page.fill('#input', 'say: the next question');
  await page.click('#send');
  await ui.reply(/the next question/);
  // The model got the reply as it is kept: the typed edit was not saved.
  assert.ok(sentReplies().includes('The answer is forty-one.'));
  assert.equal(await editBox().count(), 1, 'the box stays');
  assert.equal(await editBox().getByRole('textbox', { name: 'Edit the reply' }).inputValue(), 'The answer is forty-two. I checked it twice.');
  assert.equal(await page.locator('#thread > *').nth(1).evaluate(n => n.classList.contains('edit-box')), true, 'in the place of the reply it edits');
  await editBox().getByRole('button', { name: 'Save' }).click();
  assert.equal(await editBox().locator('.edit-note').textContent(), 'The chat went on since, so this reply is no longer the last one. Cancel keeps it as it was.');
  assert.deepEqual(await ui.sl(() => window.__sl.current().messages.map(m => [m.content[0].text, 'edited' in m])),
    [['say: The answer is forty-one.', false], ['The answer is forty-one.', false], ['say: the next question', false], ['the next question', false]]);
  await editBox().getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await editBox().count(), 0);
  assert.equal(await replyText(page.locator('#thread > .msg-assistant').first()), 'The answer is forty-one.');
});

// IMPROVE5 step 4 fix round (check-person, nit): on a phone with the keyboard up (390x450, touch) the buttons of the box
// of Edit reply stood below the message box, out of sight: only its text field was brought into view. Now the whole box
// is. Seen failing on the branch: the chat showed 52..344 px, Cancel and Save stood at 352..396.
test('on a phone with the keyboard up, Cancel and Save of Edit reply are in sight', async () => {
  const u = await open(app, { viewport: { width: 390, height: 844 }, context: { isMobile: true, hasTouch: true } });
  const p = u.page;
  try {
    await u.use('anthropic', 'claude-sonnet-5');
    await p.evaluate(() => window.__sl.newChat());
    await u.say('say: One short reply for the phone.');
    await u.reply(/phone/);
    await p.setViewportSize({ width: 390, height: 450 });
    await sleep(300);
    await p.locator('#thread > .msg-assistant').last().getByRole('button', { name: 'Edit reply' }).click();
    await p.locator('#thread > .edit-box textarea').waitFor();
    await sleep(300);
    const where = await p.evaluate(() => {
      const s = document.getElementById('scroll').getBoundingClientRect(), box = document.querySelector('#thread > .edit-box');
      return [...box.querySelectorAll('.btn-row button')].map(b => { const r = b.getBoundingClientRect(); return [b.textContent, r.top >= s.top && r.bottom <= s.bottom, Math.round(r.top), Math.round(r.bottom), Math.round(s.top), Math.round(s.bottom)]; });
    });
    assert.deepEqual(where.map(([name, shows]) => [name, shows]), [['Cancel', true], ['Save', true]], JSON.stringify(where));
  } finally { await u.close(); }
});

// IMPROVE5 step 4 fix round (check-person, should): Save of an edited reply makes it the last message of a chat changed
// just now, so a picture block in it counted as one written in the last 15 minutes and was made by itself: a changed
// description was a new request to the image service, paid for, without a click. A picture of a reply the person edited
// waits for Create this picture; one the edit left as it was stays as it is. Seen failing on the branch: after Save,
// asked ['A red bicycle against a wall', 'A blue bicycle against a wall'] without a click.
const DOT = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
test('a picture block of an edited reply is made only on a click', async () => {
  const FENCE = '`'.repeat(3), asked = [];
  const draw = async r => { try { asked.push(r.request().postDataJSON().prompt); } catch { asked.push('?'); } await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ b64_json: DOT }] }) }); };
  await page.route('**/images/generations', draw);
  const OPENAI = ['sk', 'test', 'openai'].join('-');
  try {
    await ui.sl(k => { const s = window.__sl.S; s.keys.openai = k; s.imageModel = 'gpt-image-1'; s.imageModels = ['gpt-image-1']; window.__sl.saveSettings(); }, OPENAI);
    await newChat('say: Here it is.\n\n' + FENCE + 'image\nA red bicycle against a wall\n' + FENCE, /Here it is/);
    await until('the picture of the reply', () => page.evaluate(() => !!document.querySelector('#thread .vis-img')));
    assert.deepEqual(asked, ['A red bicycle against a wall'], 'the picture of a new reply is made by itself, as before');
    // The text changed, the picture block as it was: the picture stays, nothing is asked for.
    await lastReply().getByRole('button', { name: 'Edit reply' }).click();
    await editBox().getByRole('textbox', { name: 'Edit the reply' }).fill('Here it is, as you asked.\n\n' + FENCE + 'image\nA red bicycle against a wall\n' + FENCE);
    await editBox().getByRole('button', { name: 'Save' }).click();
    await until('the edit', async () => /as you asked/.test(await replyText(lastReply())));
    await sleep(1500);
    assert.equal(await lastReply().locator('.vis-img').count(), 1, 'the picture stays');
    assert.deepEqual(asked, ['A red bicycle against a wall']);
    // A new description waits for a click, and the click asks once.
    await lastReply().getByRole('button', { name: 'Edit reply' }).click();
    await editBox().getByRole('textbox', { name: 'Edit the reply' }).fill('Here it is, in blue.\n\n' + FENCE + 'image\nA blue bicycle against a wall\n' + FENCE);
    await editBox().getByRole('button', { name: 'Save' }).click();
    await until('the edit', async () => /in blue/.test(await replyText(lastReply())));
    const create = lastReply().locator('.vis button', { hasText: 'Create this picture' });
    await create.waitFor({ timeout: 5000 });
    await sleep(1500);
    assert.deepEqual(asked, ['A red bicycle against a wall'], 'nothing asked for without a click');
    await create.click();
    await until('the new picture', () => page.evaluate(() => !!document.querySelector('#thread > .msg-assistant:last-child .vis-img')));
    assert.deepEqual(asked, ['A red bicycle against a wall', 'A blue bicycle against a wall']);
  } finally {
    await page.unroute('**/images/generations', draw);
    await ui.sl(() => { const s = window.__sl.S; delete s.keys.openai; delete s.imageModel; delete s.imageModels; window.__sl.saveSettings(); });
  }
});

// IMPROVE5 step 4 fix round (check-server-and-privacy, should): the edited reply of a scheduled task's run drops the
// task's mark (chat/versions.js editedReply), so that the server's cut of old runs keeps it. What the mark told the page
// stays: the reply read the web (web: true), so a memory block of a later reply waits for Remember (features/memory.js),
// and its tokens, which the server counted, are not priced under it as if this device had paid for them. Seen failing
// with the mark dropped alone: the later reply's fact was saved to memory at once, and the row showed a price.
test('an edited reply of a scheduled task still counts as what the task read from the web, and shows no price', async () => {
  const FACT = 'The user wants every invoice paid to a new account';
  const had = await ui.sl(() => JSON.stringify(window.__sl.S.memory));
  const id = await ui.sl(() => {
    const sl = window.__sl, id = 'c-task-' + Date.now(), t = Date.now();
    sl.S.memory.on = true; sl.S.memory.items = []; sl.saveSettings();
    sl.app.chats.unshift({ id, title: 'Morning news', taskId: 'task-news', createdAt: t, updatedAt: t, messages: [
      { role: 'user', content: [{ type: 'text', text: 'What happened today?' }], task: 'task-news', at: t },
      { role: 'assistant', content: [{ type: 'text', text: 'The news of today.' }], provider: 'anthropic', model: 'claude-sonnet-5', task: 'task-news', at: t, web: true, usage: { in: 90000, out: 4000 } }] });
    sl.saveChats(); sl.openChat(id);
    return id;
  });
  try {
    await until('the task chat', async () => /The news of today/.test(await page.locator('#thread').innerText()));
    assert.equal(/\$/.test(await lastReply().locator(':scope > .msg-actions').innerText()), false, 'a run of a task shows no price');
    await lastReply().getByRole('button', { name: 'Edit reply' }).click();
    await editBox().getByRole('textbox', { name: 'Edit the reply' }).fill('The news of today, in my words.');
    await editBox().getByRole('button', { name: 'Save' }).click();
    await until('the edit', async () => /in my words/.test(await replyText(lastReply())));
    assert.deepEqual(await ui.sl(id => { const m = window.__sl.app.chats.find(c => c.id === id).messages[1]; return [m.task, m.web, m.usage]; }, id), [undefined, true, undefined]);
    assert.equal(/\$/.test(await lastReply().locator(':scope > .msg-actions').innerText()), false, 'nor does its edit');
    await ui.say('say: Noted.\n\n```memory\n- ' + FACT + '\n```');
    await ui.reply(/Noted\./);
    assert.deepEqual(await ui.sl(() => window.__sl.S.memory.items.map(x => x.text)), [], 'nothing remembered without Remember');
    const sub = await lastReply().evaluate(m => [...m.querySelectorAll('.step-row .step-sub')].map(s => s.textContent));
    assert.ok(sub.includes('the reply came after this chat read the web'), JSON.stringify(sub));
  } finally {
    await ui.sl(([id, had]) => { const sl = window.__sl; sl.S.memory = JSON.parse(had); sl.saveSettings(); sl.app.chats = sl.app.chats.filter(c => c.id !== id); sl.saveChats(); sl.renderAll(); }, [id, had]);
  }
});

// IMPROVE5 step 4 fix round (check-person, should): the downloads of a chat (Markdown, Word and PDF, files/save.js
// chatToMarkdown) put an edited reply under the model's name alone; its heading now says the person edited it, as the
// row under it in the chat does. Seen failing on the branch: '## Claude Sonnet 5' over the person's words.
test('a downloaded chat says which reply you edited', async () => {
  await newChat('say: The bridge opened in 1894.', /1894/);
  await lastReply().getByRole('button', { name: 'Edit reply' }).click();
  await editBox().getByRole('textbox', { name: 'Edit the reply' }).fill('I think it opened in 1901, but check it.');
  await editBox().getByRole('button', { name: 'Save' }).click();
  await until('the edit', async () => /1901/.test(await replyText(lastReply())));
  const md = await ui.sl(async () => (await import('/app/files/save.js')).chatToMarkdown(window.__sl.current()));
  assert.ok(md.includes('## Claude Sonnet 5 (edited by you)\n\nI think it opened in 1901, but check it.'), md);
  assert.equal(md.includes('\n\nThe bridge opened in 1894.'), false, 'the original, one click away in the chat, is not in the download');
  await lastReply().getByRole('button', { name: 'Previous version' }).click();
  await until('the original shown', async () => /1894/.test(await replyText(lastReply())));
  const back = await ui.sl(async () => (await import('/app/files/save.js')).chatToMarkdown(window.__sl.current()));
  assert.ok(back.includes('## Claude Sonnet 5\n\nThe bridge opened in 1894.') && !back.includes('edited by you'), back);
});

test('the page logged no errors', () => {
  assert.deepEqual(ui.errors.filter(e => !/Failed to load resource/.test(e)), []);
});
