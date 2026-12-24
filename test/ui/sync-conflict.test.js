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
// Delete in the menu of the open chat (its title above the conversation), and Delete chat in the question.
async function deleteOpen(u, id) {
  await u.sl(id => window.__sl.openChat(id), id);
  await u.page.click('#topTitleBtn'); await u.page.click('.menu button:has-text("Delete")'); await u.page.click('#cfYes');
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
