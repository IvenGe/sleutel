'use strict';
// Two devices of one person change the same chat, or one deletes what the other holds: nothing either wrote is lost,
// and nothing is deleted that the person did not delete (SYNC-DESIGN 5.2, 5.6, 5.12). With a Sleutel of its own (see
// lib.js), of this checkout or of the one SYNC_REPO names:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sync-conflict.test.js
//
// Seen failing against OLD (SYNC_REPO=$S/sync-page-old, today's page and server, step E1):
//   'chat-overwrite-two-devices: ...' failed with "the server holds what both devices wrote: {... [say: Sure, where to?,
//   Sure, where to?, say: PHONE ANSWER about trains, PHONE ANSWER about trains] ...}": the laptop's question and answer
//   were gone (today's rule "newer edits here win" let the phone's upload replace the record whole).
//   'Delete chat on A removes it on B after a round, and a chat that B lacks is never deleted on the server' failed with
//   "the chat that B lacks is still on the server": B's store had lost the chat, and today's push sent a delete for every
//   chat its notes knew and its list did not hold.
//   'a chat deleted before the first check after the update, ...' failed with "waited for the delete on the server":
//   today's pull after the reload brought the page's own last upload of the chat back (its revision was above the
//   cursor of the pull before that upload), which put the deleted chat back in the list before a push sent the delete.
//
// Seen failing against OLD (step E4), run once with SYNC_REPO set as above and --test-name-pattern naming them:
//   'chat-overwrite-two-devices, variant: A pins, B adds ...' failed with "the pin of the laptop stays: ... false !== true":
//   the phone's newer copy replaced the record whole and took the pin away.
//   'stale-upload-overwrites: ...' failed with "both runs of the task stay on the server: ... 2 !== 4": the phone's upload
//   from its copy before the second run replaced the record, and that run's question and answer were gone.
//   'task-result-lost-while-chat-answers: ...' failed with "the three runs on the server: [[task-slow, user], [task-slow,
//   assistant], [, user], [, assistant]] 2 !== 6": the pull passed the answering chat by and moved its cursor on, and the
//   page's upload after the answer replaced the two runs that had come meanwhile.
// These three passed on this branch before step E4 (the bases of E1, the busy rule of E3, mergeChat's tail rule); they
// guard what E4 closes with them. 'three conflicts on one chat within a minute ...' is a guard too: it passed on the
// branch before E4 (p1AfterPush holds the chat, p1Push keeps it back).
// Cannot run against OLD (today's server takes an unlabelled upload as it is, and keeps no proposals): the tests of
// older pages were written todo and seen failing on this branch before E4 (at 83913e5): 'an old page's upload ...' with
// "waited for the merge on the server, and the proposal gone" (the page never asked for the proposals), 'an old page's
// delete is asked about ...' with a time-out waiting for the question (none was asked), 'the last upload of the page
// before ...' with "waited for the rename on the server, and the proposal done", 'an old page's settings and
// projects ...' with "waited for both merged on the server, and their proposals done", and 'an old page's change to a
// chat deleted here ...' with "waited for the chat back here, with the older page's line, and on the server" (the delete
// went up, and the older page's change stayed aside). 'the last
// upload of the page before ...' also fails with the cure but without its rule that a proposal with nothing new for the
// copy here still goes up (a mutant of core/sync.js settleProposals): "waited for the rename on the server, and the
// proposal done", as p1Legacy alone counts it done while the server lacks it.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

let app, A, B;
before(async () => { app = await stack({ repo: probe.repoUnderTest() }); A = await open(app); B = await open(app); });
after(async () => { for (const u of [A, B]) if (u) await u.close(); if (app) await app.stop(); await done(); });

async function until(what, fn, ms = 30000) {
  for (const end = Date.now() + ms; ;) { if (await fn()) return; if (Date.now() > end) throw new Error('waited for ' + what); await sleep(150); }
}
const holds = (u, id) => u.sl(id => window.__sl.app.chats.some(c => c.id === id), id);
const chatOf = (u, id) => u.sl(id => window.__sl.app.chats.find(c => c.id === id) || null, id);
const words = c => JSON.stringify(c || null);
// A round of a device: what it changed goes up, what changed elsewhere comes in.
const round = u => u.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });
// A chat made on device u with one question and its answer, until the server has it; gives its id.
async function chatOn(u, say, answer) {
  await u.page.click('#newChat');
  await u.say(say); await u.reply(answer);
  const id = await u.sl(() => window.__sl.app.currentId);
  await until('the chat on the server', async () => { await round(u); return !!await probe.chatOnServer(app, id); });
  return id;
}
// Delete in the menu of the open chat (its title above the conversation), and Close of the toast that offers Undo, which
// makes the delete (since UX-FEATURES there is no question: Close takes the place of Delete chat in it).
async function deleteOpen(u, id) {
  await u.sl(id => window.__sl.openChat(id), id);
  await u.page.click('#topTitleBtn'); await u.page.click('.menu button:has-text("Delete")'); await u.page.click('#toast .toast-x');
  await u.page.waitForFunction(() => !document.getElementById('confirm').open);
}

test('chat-overwrite-two-devices: A adds a message, B, not synced, adds another: one chat with two versions where they parted', async () => {
  const id = await chatOn(A, 'say: Sure, where to?', /Sure, where to/);
  await until('the chat on the phone', async () => { await round(B); return holds(B, id); });

  // The phone hears nothing more from the server for now: its next pull is a while off.
  await B.page.route(/\/api\/sync/, r => r.abort());
  try {
    // On the laptop (A): one more question and its answer, which reach the server.
    await A.sl(id => window.__sl.openChat(id), id);
    await A.say('say: LAPTOP ANSWER about hotels'); await A.reply(/LAPTOP ANSWER/);
    await until('the laptop\'s answer on the server', async () => { await round(A); return words(await probe.chatOnServer(app, id)).includes('LAPTOP ANSWER'); });
    // On the phone (B), which has not seen that: a follow-up in the same chat.
    await B.sl(id => window.__sl.openChat(id), id);
    await B.say('say: PHONE ANSWER about trains'); await B.reply(/PHONE ANSWER/);
  } finally { await B.page.unroute(/\/api\/sync/); }

  // The phone's next round, then the laptop's.
  await until('the phone\'s answer on the server', async () => { await round(B); return words(await probe.chatOnServer(app, id)).includes('PHONE ANSWER'); });
  await round(B); await round(A);
  const onServer = await probe.chatOnServer(app, id), copy = await probe.serverCopy(app);
  assert.ok(words(onServer).includes('LAPTOP ANSWER') && words(onServer).includes('PHONE ANSWER'), 'the server holds what both devices wrote: ' + words(onServer).slice(0, 600));
  assert.deepEqual(copy.chats.map(c => c.id), [id], 'one chat, not two');
  // Where they parted (after the first question and its answer) the chat has two versions: the laptop's and the phone's.
  const at = onServer.messages[2];
  assert.ok(Array.isArray(at.versions) && at.versions.length === 2, 'two versions at the third message: ' + words(at).slice(0, 400));
  assert.ok(words(at.versions).includes('LAPTOP ANSWER') && words(at.versions).includes('PHONE ANSWER'), 'one of each device');
  // Both devices hold that chat.
  for (const u of [A, B]) assert.equal(words(await chatOf(u, id)).includes('LAPTOP ANSWER') && words(await chatOf(u, id)).includes('PHONE ANSWER'), true);
});

test('Delete chat on A removes it on B after a round, and a chat that B lacks is never deleted on the server', async () => {
  const gone = await chatOn(A, 'say: Delete me later.', /Delete me later/);
  const kept = await chatOn(A, 'say: Keep me always.', /Keep me always/);
  await until('both chats on the phone', async () => { await round(B); return await holds(B, gone) && await holds(B, kept); });

  // Delete chat on A: the delete goes up, and the phone's next round takes the chat away there too.
  await deleteOpen(A, gone);
  assert.equal(await holds(A, gone), false);
  await until('the delete on the server', async () => { await round(A); return (await probe.serverCopy(app)).deleted.some(([d]) => d === gone); });
  await until('the chat gone on the phone', async () => { await round(B); return !await holds(B, gone); });
  assert.equal(await probe.chatOnServer(app, gone), null);

  // The phone's store loses the other chat (as a store that stopped saving, or a cleared browser can): it starts without
  // it. Its rounds never delete it on the server: only the person deletes.
  await B.sl(id => {
    const k = 'sleutel.u.' + localStorage.getItem('sleutel.account') + '.chats.v1';
    localStorage.setItem(k, JSON.stringify(JSON.parse(localStorage.getItem(k) || '[]').filter(c => c.id !== id)));
  }, kept);
  await B.reload();
  assert.equal(await holds(B, kept), false, 'the phone starts without it');
  for (let i = 0; i < 3; i++) { await round(B); await sleep(300); }
  const copy = await probe.serverCopy(app);
  assert.ok(copy.chats.some(c => c.id === kept), 'the chat that B lacks is still on the server');
  assert.ok(!copy.deleted.some(([d]) => d === kept), 'and no delete of it');
  assert.ok(words(await probe.chatOnServer(app, kept)).includes('Keep me always'));
  // A still has it.
  await round(A);
  assert.equal(await holds(A, kept), true);
});

// The first page load after the update starts with the notes of the page before, which know no revisions, and the
// person deletes a chat before this device has checked with the server. The delete still reaches the server, on the
// revision of the copy this device had synced, and the chat does not come back.
test('a chat deleted before the first check after the update, with the notes of the page before, is deleted on the server', async () => {
  const id = await chatOn(A, 'say: Gone before the check.', /Gone before the check/);
  // The notes as the page before Release 1 wrote them: the cursor and the signatures, no revisions.
  await A.sl(() => {
    const k = Object.keys(localStorage).find(k => /\.sync\.v1$/.test(k)), m = JSON.parse(localStorage.getItem(k));
    for (const f of ['pv', 'rev', 'del', 'held', 'boot', 'conflicts']) delete m[f];
    localStorage.setItem(k, JSON.stringify(m));
  });
  // Loaded again while the server cannot be asked: no round, so no check, before the delete.
  await A.page.route(/\/api\/sync/, r => r.abort());
  try {
    await A.page.reload();
    await A.page.waitForFunction(i => window.__sl && window.__sl.sync && window.__sl.sync.on() && window.__sl.app.chats.some(c => c.id === i), id, { timeout: 30000 });
    await deleteOpen(A, id);
    assert.equal(await holds(A, id), false);
  } finally { await A.page.unroute(/\/api\/sync/); }
  await until('the delete on the server', async () => { await round(A); return (await probe.serverCopy(app)).deleted.some(([d]) => d === id); });
  assert.equal(await probe.chatOnServer(app, id), null);
  for (let i = 0; i < 2; i++) await round(A);
  assert.equal(await holds(A, id), false, 'and it does not come back');
});

/* ---- step E4: the other device's changes of other fields, scheduled tasks, and older pages ---- */

// The API of the stack, as another device of the same person reaches it (the tasks, and an older page's requests).
const apiAt = route => `http://127.0.0.1:${app.apiPort}/api${route}`;
const api = (method, route, body) => fetch(apiAt(route), { method, headers: body ? { 'content-type': 'application/json', 'x-sleutel': '1' } : {}, body: body ? JSON.stringify(body) : undefined })
  .then(async r => ({ status: r.status, json: await r.json().catch(() => null) }));
// A scheduled task that only runs when the test says so (Run now), in the chat the server gives it; gives that chat's id
// after its first run, once the page holds that chat.
async function taskChat(id, prompt) {
  assert.equal((await api('PUT', '/tasks', { tasks: [{ id, title: 'Task ' + id, prompt, time: '08:00', repeat: 'daily', days: [], tz: 'Europe/Brussels', provider: 'anthropic', model: 'claude-haiku-5-5', web: false, enabled: false }] })).status, 200);
  await runTask(id, 2);
  const chat = (await api('GET', '/tasks')).json.tasks.find(t => t.id === id).chatId;
  await until('the task\'s chat on the page', async () => { await round(A); return holds(A, chat); });
  return chat;
}
// Run now, until the chat of the task holds n of its messages on the server.
async function runTask(id, n) {
  assert.equal((await api('POST', `/tasks/${id}/run`, {})).status, 200);
  await until(`run ${n / 2} of the task on the server`, async () => {
    const t = (await api('GET', '/tasks')).json.tasks.find(x => x.id === id), c = t && t.chatId ? await probe.chatOnServer(app, t.chatId) : null;
    return !!c && c.messages.filter(m => m.task === id).length >= n;
  }, 60000);
}
const taskMessages = (c, id) => (c ? c.messages : []).filter(m => m.task === id).length;
const order = m => (m.task ? 'task' : m.role);

test('chat-overwrite-two-devices, variant: A pins, B adds: one chat with both', async () => {
  const id = await chatOn(A, 'say: Where shall we go in spring?', /Where shall we go in spring/);
  await until('the chat on the phone', async () => { await round(B); return holds(B, id); });
  await B.page.route(/\/api\/sync/, r => r.abort());
  try {
    // On the laptop (A): Pin in the menu of the open chat, which reaches the server.
    await A.sl(id => window.__sl.openChat(id), id);
    await A.page.click('#topTitleBtn'); await A.page.click('.menu button:has-text("Pin")');
    await until('the pin on the server', async () => { await round(A); return (await probe.chatOnServer(app, id) || {}).pinned === true; });
    // On the phone (B), which has not seen that: a line more in the same chat.
    await B.sl(id => window.__sl.openChat(id), id);
    await B.say('say: PHONE ADDS a line about the coast'); await B.reply(/PHONE ADDS/);
  } finally { await B.page.unroute(/\/api\/sync/); }
  await until('the phone\'s line on the server', async () => { await round(B); return words(await probe.chatOnServer(app, id)).includes('PHONE ADDS'); });
  await round(A); await round(B);
  const onServer = await probe.chatOnServer(app, id);
  assert.equal(onServer.pinned, true, 'the pin of the laptop stays: ' + words(onServer).slice(0, 300));
  assert.ok(words(onServer.messages).includes('PHONE ADDS'), 'the phone\'s line stays');
  assert.equal((await probe.serverCopy(app)).chats.filter(c => c.id === id).length, 1, 'one chat, not two');
  for (const u of [A, B]) {
    const c = await chatOf(u, id);
    assert.equal(c.pinned, true, 'pinned on both devices'); assert.ok(words(c.messages).includes('PHONE ADDS'), 'the line on both devices');
  }
});

test('stale-upload-overwrites: a task adds its answer; the phone sends a follow-up 5 s later from its older copy: one chat with both', async () => {
  const chat = await taskChat('task-stale', 'say: TASK NEWS of the morning');
  // The phone's pulls bring nothing of that chat from now on: what it holds is the copy before the next run.
  const stale = u => /\/api\/sync\?/.test(u.href) && !/[?&](ids|list|legacy)=/.test(u.href);
  await A.page.route(stale, async r => {
    const res = await r.fetch(), j = await res.json();
    if (Array.isArray(j.chats)) j.chats = j.chats.filter(c => c.id !== chat);
    await r.fulfill({ status: res.status(), contentType: 'application/json', body: JSON.stringify(j) });
  });
  try {
    await runTask('task-stale', 4);
    await sleep(5000);
    await A.sl(id => window.__sl.openChat(id), chat);
    await A.say('say: FOLLOW-UP sent from the phone'); await A.reply(/FOLLOW-UP sent/);
    await until('the follow-up on the server', async () => { await round(A); return words(await probe.chatOnServer(app, chat)).includes('FOLLOW-UP sent'); });
  } finally { await A.page.unroute(stale); }
  await round(A);
  const onServer = await probe.chatOnServer(app, chat);
  assert.equal(taskMessages(onServer, 'task-stale'), 4, 'both runs of the task stay on the server: ' + words(onServer.messages).slice(0, 600));
  assert.ok(words(onServer.messages).includes('FOLLOW-UP sent'), 'and the follow-up');
  const here = await chatOf(A, chat);
  assert.equal(taskMessages(here, 'task-stale'), 4, 'both runs here'); assert.ok(words(here.messages).includes('FOLLOW-UP sent'), 'and the follow-up here');
  // The run the phone had not seen goes after the phone's messages (SYNC-DESIGN 5.2).
  for (const c of [onServer, here]) assert.deepEqual(c.messages.map(order), ['task', 'task', 'user', 'assistant', 'task', 'task']);
});

test('task-result-lost-while-chat-answers: a slow answer in a task\'s chat while the task runs twice: both runs and the answer', async () => {
  const chat = await taskChat('task-slow', 'say: TASK REPORT of the hour');
  await A.sl(id => window.__sl.openChat(id), chat);
  await A.say('slow: ' + Array.from({ length: 80 }, (_, i) => 'word' + i).join(' '));
  await A.page.waitForFunction(() => /word3\b/.test(document.getElementById('thread').innerText), null, { timeout: 30000 });
  // While the answer comes: two runs of the task land on the server, and the half-minute pull comes.
  await runTask('task-slow', 4); await runTask('task-slow', 6);
  assert.equal(await A.sl(() => !!window.__sl.app.streaming), true, 'the answer is still on its way');
  await A.sl(() => window.__sl.sync.pull());
  // The answer ends (the task's runs may come after it in the thread once they are taken in).
  await A.page.waitForFunction(() => !window.__sl.app.streaming && /word79/.test(document.getElementById('thread').innerText), null, { timeout: 60000 });
  await until('the answer on the server', async () => { await round(A); return words(await probe.chatOnServer(app, chat)).includes('word79'); });
  await round(A);
  const onServer = await probe.chatOnServer(app, chat), here = await chatOf(A, chat);
  for (const [c, where] of [[onServer, 'on the server'], [here, 'here']]) {
    assert.equal(taskMessages(c, 'task-slow'), 6, `the three runs ${where}: ` + words(c.messages.map(m => [m.task || '', m.role])).slice(0, 400));
    assert.ok(words(c.messages).includes('word79') && words(c.messages).includes('slow: word0'), `the question and the answer ${where}`);
    // The two runs that came while it answered go after the answer (SYNC-DESIGN 5.2).
    assert.deepEqual(c.messages.map(order), ['task', 'task', 'user', 'assistant', 'task', 'task', 'task', 'task'], where);
  }
});

test('three conflicts on one chat within a minute hold it for a minute: the rounds after them do not send it', async () => {
  const id = await chatOn(A, 'say: Held for a while.', /Held for a while/);
  const rev = (await probe.serverCopy(app)).chats.find(c => c.id === id).rev;
  // Every upload of that chat meets a conflict, as when other devices write it again and again.
  let puts = 0;
  const batch = /\/api\/batch$/;
  await A.page.route(batch, async r => {
    const b = JSON.parse(r.request().postData() || '{}');
    if (!(b.put || []).some(c => c && c.id === id)) return r.continue();
    puts++;
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ revs: {}, conflicts: [{ id, rev }], refused: [], now: rev }) });
  });
  try {
    await A.sl(id => window.__sl.openChat(id), id);
    await A.say('say: A change that meets conflicts'); await A.reply(/meets conflicts/);
    for (let i = 0; i < 4; i++) await round(A);
    assert.equal(puts, 3, 'three uploads, then it is held');
    const held = await A.sl(id => { const k = Object.keys(localStorage).find(k => /\.sync\.v1$/.test(k)); return (JSON.parse(localStorage.getItem(k)).held || {})[id] || null; }, id);
    assert.equal(held && held.why, 'conflict');
    assert.ok(held.until > Date.now() + 45000, 'for about a minute');
  } finally { await A.page.unroute(batch); }
  await round(A);
  assert.equal(puts, 3);
  assert.ok(!words(await probe.chatOnServer(app, id)).includes('meets conflicts'), 'not sent while it is held');
});

// Cannot run against OLD: today's server takes an unlabelled upload as it is, and keeps no proposals.
// What an older page that is still open sends: unlabelled, as it always did. The server keeps it aside (3.5).
const oldPage = body => api('POST', '/batch', body);
// The proposals that wait on the server for the chat id, as a labelled pull with legacy=1 gives them.
const proposals = async id => (await api('GET', `/sync?since=${Number.MAX_SAFE_INTEGER}&pv=1&tab=probe-legacy&legacy=1`)).json.legacy.items.filter(p => p.id === id);

test('an old page\'s upload (an unlabelled batch sent by the test) is merged, and its proposal leaves the server only after the merged chat is stored', async () => {
  const id = await chatOn(A, 'say: Plans for the garden.', /Plans for the garden/);
  // The copy an older page holds: the server's, with a question it added.
  const old = structuredClone(await probe.chatOnServer(app, id));
  old.messages.push({ role: 'user', content: [{ type: 'text', text: 'A QUESTION from the old page' }] });
  old.updatedAt = Date.now();
  // Meanwhile this page goes on: newer work that the old page's copy lacks.
  await A.sl(id => window.__sl.openChat(id), id);
  await A.say('say: NEWER ANSWER on this page'); await A.reply(/NEWER ANSWER/);
  await until('the newer answer on the server', async () => { await round(A); return words(await probe.chatOnServer(app, id)).includes('NEWER ANSWER'); });
  // The older page sends its copy: the server keeps it aside, and the record stays as it is.
  assert.equal((await oldPage({ put: [old], del: [] })).status, 200);
  const waiting = await proposals(id);
  assert.deepEqual(waiting.map(p => [p.kind, p.id]), [['chat', id]]);
  assert.ok(!words(await probe.chatOnServer(app, id)).includes('A QUESTION from the old page'));
  const pid = waiting[0].pid, bodies = [];
  const seen = req => { if (req.method() === 'POST' && /\/api\/batch$/.test(req.url())) bodies.push(JSON.parse(req.postData() || '{}')); };
  A.page.on('request', seen);
  try {
    await until('the merge on the server, and the proposal gone', async () => {
      await round(A);
      const c = words(await probe.chatOnServer(app, id));
      return c.includes('A QUESTION from the old page') && c.includes('NEWER ANSWER') && !(await proposals(id)).length;
    });
  } finally { A.page.off('request', seen); }
  const carries = bodies.findIndex(b => (b.put || []).some(c => c && c.id === id)), tells = bodies.findIndex(b => (b.done || []).includes(pid));
  assert.ok(carries >= 0, 'a batch carried the merged chat');
  assert.ok(tells > carries, `the proposal was named done after the batch that carried the merge: ${JSON.stringify(bodies.map(b => [(b.put || []).map(c => c.id), b.done]))}`);
  assert.ok(bodies.every(b => !((b.put || []).some(c => c && c.id === id) && (b.done || []).includes(pid))), 'never in the batch that carries the merge');
  // Both conversations: the newer page's shown, the old page's as a version where they parted; on both devices.
  await until('the merge on the phone', async () => { await round(B); return words(await chatOf(B, id)).includes('A QUESTION from the old page'); });
  for (const u of [A, B]) { const c = words(await chatOf(u, id)); assert.ok(c.includes('NEWER ANSWER') && c.includes('A QUESTION from the old page')); }
  assert.ok(words((await chatOf(A, id)).messages.slice(-1)).includes('NEWER ANSWER'), 'the conversation shown here stays the one shown');
});

test('an old page\'s delete is asked about: Keep them keeps the chat here and on the server; Delete them here too deletes it', async () => {
  const id = await chatOn(A, 'say: Recipes to keep.', /Recipes to keep/), title = (await chatOf(A, id)).title;
  const asked = async () => { await A.page.waitForFunction(() => document.getElementById('confirm').open, null, { timeout: 30000 }); return A.page.evaluate(() => ['cfTitle', 'cfText', 'cfYes', 'cfNo'].map(x => document.getElementById(x).textContent)); };
  try {
    // An older page deletes it: the server keeps that aside, and the chat stays.
    assert.equal((await oldPage({ put: [], del: [id] })).status, 200);
    assert.deepEqual((await proposals(id)).map(p => [p.kind, p.id]), [['del', id]]);
    await round(A);
    const [head, text, yes, no] = await asked();
    assert.match(head, /here too\?$/);
    assert.ok(text.startsWith('An older Sleutel page deleted 1 chat: ') && text.includes(title), text);
    assert.deepEqual([yes, no], ['Delete them here too', 'Keep them']);
    assert.equal(await holds(A, id), true, 'nothing is deleted while it asks');
    // Keep them: the chat stays here and on the server, and the proposal goes.
    await A.page.click('#cfNo');
    await until('the proposal done', async () => { await round(A); return !(await proposals(id)).length; });
    assert.equal(await holds(A, id), true);
    assert.ok(words(await probe.chatOnServer(app, id)).includes('Recipes to keep'));
    assert.ok(!(await probe.serverCopy(app)).deleted.some(([d]) => d === id));
    for (let i = 0; i < 2; i++) await round(A);
    assert.equal(await A.page.evaluate(() => document.getElementById('confirm').open), false, 'and it does not ask again');
    // The older page deletes it again: Delete them here too deletes it here and on the server.
    assert.equal((await oldPage({ put: [], del: [id] })).status, 200);
    await round(A); await asked();
    await A.page.click('#cfYes');
    await until('the delete on the server, and the proposal done', async () => { await round(A); return (await probe.serverCopy(app)).deleted.some(([d]) => d === id) && !(await proposals(id)).length; });
    assert.equal(await holds(A, id), false);
    assert.equal(await probe.chatOnServer(app, id), null);
  } finally { await A.page.evaluate(() => { if (document.getElementById('confirm').open) document.getElementById('cfNo').click(); }); }
});

test('an old page\'s change to a chat deleted here before its delete went up wins: the chat comes back with it, and the page says so', async () => {
  const id = await chatOn(A, 'say: Shopping for the week.', /Shopping for the week/);
  const old = structuredClone(await probe.chatOnServer(app, id));
  old.messages.push({ role: 'user', content: [{ type: 'text', text: 'AN OLD PAGE LINE after the delete' }] });
  old.updatedAt = Date.now();
  // Deleted here while the server cannot be reached, so the delete has not gone up when the older page sends its change.
  await A.page.route(/\/api\/sync/, r => r.abort());
  try {
    await deleteOpen(A, id);
    assert.equal(await holds(A, id), false);
    assert.equal((await oldPage({ put: [old], del: [] })).status, 200);
  } finally { await A.page.unroute(/\/api\/sync/); }
  await until('the chat back here, with the older page\'s line, and on the server', async () => {
    await round(A);
    return words(await chatOf(A, id)).includes('AN OLD PAGE LINE') && words(await probe.chatOnServer(app, id)).includes('AN OLD PAGE LINE') && !(await proposals(id)).length;
  });
  assert.ok(!(await probe.serverCopy(app)).deleted.some(([d]) => d === id), 'no delete on the server');
  await A.page.waitForFunction(() => /was changed elsewhere after you deleted it here, so it was kept\./.test(document.getElementById('toast').textContent), null, { timeout: 10000 });
});

test('an old page\'s settings and projects are merged in: a skill and a project it added join, what this page has stays, and their proposals are done once the server has them', async () => {
  await round(A);
  // This page's own: a skill and a project, on the server.
  await A.sl(() => {
    const sl = window.__sl;
    sl.S.skills = [...(sl.S.skills || []), { id: 'skill-here', name: 'Kept here', instructions: 'From this page.', on: true }]; sl.saveSettings();
    sl.projects.push({ id: 'proj-here', name: 'Project here', instructions: '', files: [] }); sl.saveProjects();
  });
  await until('the skill and the project on the server', async () => {
    await round(A);
    const s = await probe.settingsOnServer(app), p = (await probe.serverCopy(app)).projects;
    return !!s && (s.skills || []).some(x => x.id === 'skill-here') && !!p && p.data.some(x => x.id === 'proj-here');
  });
  // An older page sends the settings and the projects it has, each with one more of its own (unlabelled: kept aside).
  const s = structuredClone(await probe.settingsOnServer(app)), p = structuredClone((await probe.serverCopy(app)).projects.data);
  s.skills = [...s.skills.filter(x => x.id !== 'skill-here'), { id: 'skill-old', name: 'From the old page', instructions: 'Added there.', on: true }];
  p.push({ id: 'proj-old', name: 'Project of the old page', instructions: '', files: [] });
  assert.equal((await api('PUT', '/settings', { data: s })).status, 200);
  assert.equal((await api('PUT', '/projects', { data: p })).status, 200);
  assert.deepEqual([...await proposals('settings'), ...await proposals('projects')].map(x => x.kind), ['settings', 'projects']);
  await until('both merged on the server, and their proposals done', async () => {
    await round(A);
    const now = await probe.settingsOnServer(app), list = (await probe.serverCopy(app)).projects.data.map(x => x.id), ids = (now.skills || []).map(x => x.id);
    return ids.includes('skill-old') && ids.includes('skill-here') && list.includes('proj-old') && list.includes('proj-here') && !(await proposals('settings')).length && !(await proposals('projects')).length;
  });
  const here = await A.sl(() => [window.__sl.S.skills.map(x => x.id), window.__sl.projects.map(x => x.id)]);
  assert.ok(here[0].includes('skill-old') && here[0].includes('skill-here'), 'both skills here');
  assert.ok(here[1].includes('proj-old') && here[1].includes('proj-here'), 'both projects here');
});

// The day of the update: this very browser still ran the page before, which sent its last change after the server was
// updated: a chat it had pulled before, changed now. The server kept that upload aside, but the page before noted the
// change as sent. Loaded again, this page holds the change, and notes that say it is on the server: it is not, so it goes
// up, and only then is the proposal done. (A chat written on the server after that page's last pull comes with the pull
// instead, and the proposal is merged into it: the other tests of older pages.)
test('the last upload of the page before in this browser, kept aside by the server, goes up after the reload, and then its proposal is done', async () => {
  const id = await chatOn(A, 'say: Notes for the trip.', /Notes for the trip/);
  for (let i = 0; i < 2; i++) await round(A);
  const rev = (await probe.serverCopy(app)).chats.find(c => c.id === id).rev;
  assert.ok(await A.sl(() => { const k = Object.keys(localStorage).find(k => /\.sync\.v1$/.test(k)); return JSON.parse(localStorage.getItem(k)).since; }) >= rev, 'pulled after the chat was written');
  await A.page.route(/\/api\/sync/, r => r.abort());
  try {
    // What the page before did: renamed the chat, sent it (unlabelled: the server keeps it aside and answers as done),
    // and noted its signature as sent; its notes know no revisions.
    const copy = await A.sl(async id => {
      const { signature, lockTag } = await import('/app/core/sync-rules.js'), sl = window.__sl, c = sl.app.chats.find(x => x.id === id);
      c.title = 'Renamed on the page before'; c.updatedAt = Date.now();
      const acct = localStorage.getItem('sleutel.account'), chats = 'sleutel.u.' + acct + '.chats.v1', notes = 'sleutel.u.' + acct + '.sync.v1';
      localStorage.setItem(chats, JSON.stringify(sl.app.chats));
      const m = JSON.parse(localStorage.getItem(notes));
      for (const f of ['pv', 'rev', 'del', 'held', 'boot', 'conflicts']) delete m[f];
      m.sig[id] = signature(lockTag(sl.S), c);
      localStorage.setItem(notes, JSON.stringify(m));
      return JSON.parse(JSON.stringify(c));
    }, id);
    assert.equal((await oldPage({ put: [copy], del: [] })).status, 200);
    assert.deepEqual((await proposals(id)).map(p => [p.kind, p.id]), [['chat', id]]);
    await A.page.reload();
    await A.page.waitForFunction(i => window.__sl && window.__sl.sync && window.__sl.sync.on() && window.__sl.app.chats.some(c => c.id === i), id, { timeout: 30000 });
  } finally { await A.page.unroute(/\/api\/sync/); }
  await until('the rename on the server, and the proposal done', async () => {
    await round(A);
    return (await probe.chatOnServer(app, id) || {}).title === 'Renamed on the page before' && !(await proposals(id)).length;
  });
  await until('the rename on the phone', async () => { await round(B); return (await chatOf(B, id) || {}).title === 'Renamed on the page before'; });
});

// Repair, no-function-lost lens (probe 'oldq'). Seen failing on the branch before the repair: a question sync asks by
// itself (an older page deleted a chat: "Delete this chat here too?") took the place of the question the person had open
// ("Delete this chat?" for chat X), which silently ended as Cancel, and the person's click on the red button then deleted
// chat Y instead of X. Sync's questions now wait until the person's is answered. Changed on purpose (UX-FEATURES): Delete
// of a chat no longer asks, so the person's question is another one, Sign out? of Settings › Account, answered with
// Cancel; sync's question about chat Y still waits until it is answered.
test('a question of sync waits while the person answers a question of their own, and comes after it', async () => {
  const mk = (id, title) => ({ id, title, createdAt: Date.now(), updatedAt: Date.now(), titled: true, messages: [{ role: 'user', content: [{ type: 'text', text: 'About ' + title }] }] });
  await A.sl(l => { const sl = window.__sl; sl.app.chats.unshift(...l); sl.saveChats(); sl.renderAll(); sl.openChat('oq-x'); }, [mk('oq-x', 'Chat X the person keeps'), mk('oq-y', 'Chat Y an older page deleted')]);
  await until('both on the server', async () => { await round(A); return !!(await probe.chatOnServer(app, 'oq-x')) && !!(await probe.chatOnServer(app, 'oq-y')); });
  await A.sl(() => window.__sl.openSettingsTab('account'));
  await A.page.click('#signOut');
  await A.page.waitForSelector('#confirm[open]');
  const ask = () => A.page.evaluate(() => [document.getElementById('cfTitle').textContent, document.getElementById('cfText').textContent]);
  const mine = await ask();
  assert.equal(mine[0], 'Sign out?');
  // An older page (unlabelled requests, plain node http) pulls and deletes Y; this page's rounds run meanwhile.
  const old = (route, init) => fetch(`http://127.0.0.1:${app.apiPort}/api/${route}`, init).then(r => r.status);
  await old('sync?since=0');
  assert.equal(await old('batch', { method: 'POST', headers: { 'content-type': 'application/json', 'x-sleutel': '1' }, body: JSON.stringify({ put: [], del: ['oq-y'] }) }), 200);
  for (let i = 0; i < 6; i++) { await A.sl(() => window.__sl.sync.pull().catch(() => {})); await sleep(400); }
  assert.deepEqual(await ask(), mine, 'the person\'s question stays until they answer it');
  await A.page.click('#cfNo');                                     // Cancel: still signed in
  assert.ok(await A.sl(() => window.__sl.app.chats.some(c => c.id === 'oq-x')), 'chat X is still here');
  assert.ok(await A.sl(() => window.__sl.app.chats.some(c => c.id === 'oq-y')), 'chat Y is still here');
  await until('the question about chat Y', async () => (await A.sl(() => document.getElementById('confirm').open)) && /Delete this chat here too|older Sleutel page/.test((await ask()).join(' ')));
  await A.page.click('#cfNo');
  await A.page.waitForFunction(() => !document.getElementById('confirm').open);
});
