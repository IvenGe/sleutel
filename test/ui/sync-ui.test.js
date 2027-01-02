'use strict';
// What a merge kept aside is visible and usable (SYNC-DESIGN 5.2, 5.3, 10.3 part 6): a chip next to the title of the open
// chat ("Kept aside: n") that opens a small list with Use and Dismiss, and a "Kept aside" section in Settings › Data
// controls for the settings and the projects. With a Sleutel of its own (see lib.js), of this checkout or of the one
// SYNC_REPO names:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sync-ui.test.js
//
// Seen failing against OLD (SYNC_REPO=$S/sync-page-old, today's page and server, step U2a), each for the finding's reason:
//   all three failed with "waited for the merge on the laptop": the laptop's round sent its own value over the phone's,
//   and the phone's was kept nowhere. A probe of the same steps ($S/ux/build/sync-page/u2a-asides/probe/old-merge.js) saw
//   the chat named "Roses from the laptop" on the server and on both devices, the phone's name gone, and no asides; the
//   same for the name in the settings.
// Seen failing on this branch before the cure (the tree of step A1, run with SYNC_REPO): the merges of Release 1 kept
//   the laptop's value aside, but nothing showed it: 'two titles ...' and 'each control ...' with "waited for the chip",
//   'a text setting ...' waiting for the region "Kept aside" in Settings › Data controls.
//
// Step U2b (notices, the shape of a chat, the chat menu). Seen failing against OLD:
//   'a chat on the server whose messages are not objects ...' failed with "waited for the good chat here": today's page
//   took the chat whose message is null, its pull threw on it (core/sync.js deleted m.pending of every message) and no
//   chat came after it. On the branch with isChat as before (it looked only for a list of messages) it failed with
//   "Odd: a message that is null: not taken" (true !== false).
//   'the icon of Download as Markdown is level ...' failed (run alone) with that line's icon 15 px wide at 312 and its
//   words at 337, where every other line has a 16 px icon and its words at 338.
// Cannot run against OLD (today's server keeps no oldSeen: "the server saw it" failed), seen failing on the branch before
// the cure: 'an unlabelled request in the last 24 hours ...' with "waited for the notice": nothing was told.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');
const http = require('http');

// A is the laptop, where the merge keeps its own value aside; B is the phone, whose change reaches the server first.
let app, A, B;
before(async () => { app = await stack({ repo: probe.repoUnderTest() }); A = await open(app); B = await open(app); });
after(async () => { for (const u of [A, B]) if (u) await u.close(); if (app) await app.stop(); await done(); });

async function until(what, fn, ms = 30000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited for ' + what); await sleep(200); }
}
// A round of a device: what it changed goes up, what changed elsewhere comes in.
const round = u => u.sl(async () => { await window.__sl.sync.pull(); await window.__sl.sync.push(); });
const rounds = async (...us) => { for (let i = 0; i < 2; i++) for (const u of us) await round(u); };
// A device that cannot reach the sync of the server, and again can.
const SYNC_ROUTES = /\/api\/(sync|settings|projects|batch)\b/;
const offline = u => u.page.route(SYNC_ROUTES, r => r.abort());
const online = u => u.page.unroute(SYNC_ROUTES);
const holds = (u, id) => u.sl(id => window.__sl.chats.some(c => c.id === id), id);
const chatOf = (u, id) => u.sl(id => window.__sl.chats.find(c => c.id === id) || null, id);
// What is kept aside in a chat and has not been dismissed.
const liveIn = c => ((c && c.asides) || []).filter(x => x && !('dismissed' in x));
// A chat made on device u with one question and its answer, until the server has it; gives its id.
async function chatOn(u, say, answer) {
  await u.page.click('#newChat');
  await u.say(say); await u.reply(answer);
  const id = await u.sl(() => window.__sl.app.currentId);
  await until('the chat on the server', async () => { await round(u); return !!await probe.chatOnServer(app, id); });
  return id;
}
// A new name for a chat on device u, as Rename gives it (ui/sidebar.js): the title, marked as given by the person.
const rename = (u, id, title) => u.sl(([id, t]) => { const sl = window.__sl, c = sl.chats.find(x => x.id === id); c.title = t; c.titled = true; sl.saveChats(); sl.renderAll(); }, [id, title]);
const titleOf = async (u, id) => (await chatOf(u, id) || {}).title;
// The chat is named on both devices before they sync: the phone's name reaches the server first, the laptop's comes
// after, and the laptop's round merges the two. The phone's stands, the laptop's is kept aside.
async function namedOnBoth(id, mine, theirs) {
  await A.sl(id => window.__sl.openChat(id), id);
  await offline(A);
  try {
    await rename(A, id, mine);
    await rename(B, id, theirs);
    await until('the phone\'s name on the server', async () => { await round(B); return (await probe.chatOnServer(app, id) || {}).title === theirs; });
  } finally { await online(A); }
  await until('the merge on the laptop', async () => { await round(A); return await titleOf(A, id) === theirs; });
}
const chip = u => u.page.getByRole('button', { name: /^Kept aside/ });
const shown = async loc => (await loc.count()) > 0 && loc.first().isVisible();

test('two titles changed on two devices: the chip says Kept aside: 1; Use puts mine back on both devices; Dismiss stays after the same merge again', async () => {
  const id = await chatOn(A, 'say: Roses are red.', /Roses are red/);
  await until('the chat on the phone', async () => { await round(B); return holds(B, id); });

  // Use: the laptop's name back, on both devices.
  await namedOnBoth(id, 'Roses from the laptop', 'Roses from the phone');
  await until('the chip next to the title', () => shown(A.page.getByRole('button', { name: 'Kept aside: 1', exact: true })), 15000);
  await chip(A).click();
  const pop = A.page.getByRole('dialog', { name: 'Kept aside' });
  await pop.waitFor({ timeout: 5000 });
  const words = await pop.innerText();
  assert.ok(words.includes('Title') && words.includes('“Roses from the laptop”'), 'the list names the field and the value kept aside: ' + words);
  await pop.getByRole('button', { name: 'Use Title: “Roses from the laptop”', exact: true }).click();
  assert.equal(await titleOf(A, id), 'Roses from the laptop', 'Use puts the laptop\'s name back here at once');
  await until('the chip gone once nothing is kept aside', async () => !(await shown(chip(A))), 5000);
  await until('the laptop\'s name on the server and on the phone', async () => {
    await round(A); await round(B);
    return (await probe.chatOnServer(app, id) || {}).title === 'Roses from the laptop' && await titleOf(B, id) === 'Roses from the laptop';
  });
  assert.deepEqual(liveIn(await chatOf(B, id)), [], 'nothing is kept aside on the phone either');

  // Dismiss: the phone's name stays, and the same merge made again brings nothing back.
  await namedOnBoth(id, 'Tulips from the laptop', 'Tulips from the phone');
  await until('the chip again', () => shown(A.page.getByRole('button', { name: 'Kept aside: 1', exact: true })), 15000);
  const [kept] = liveIn(await chatOf(A, id));
  assert.equal(kept.value, 'Tulips from the laptop');
  await chip(A).click();
  await A.page.getByRole('dialog', { name: 'Kept aside' }).getByRole('button', { name: 'Dismiss Title: “Tulips from the laptop”', exact: true }).click();
  await until('the chip gone after Dismiss', async () => !(await shown(chip(A))), 5000);
  assert.equal(await titleOf(A, id), 'Tulips from the phone', 'Dismiss leaves the name that stands');
  // The dismissal takes the place of the aside in the chat (Use left one as well, for the name it put back).
  const dismissed = [kept.id];
  assert.deepEqual((await chatOf(A, id)).asides.filter(x => x.id === kept.id), [{ id: kept.id, dismissed: (await chatOf(A, id)).asides.find(x => x.id === kept.id).dismissed }], 'the dismissal is kept in the chat');
  await until('the dismissal on the server', async () => { await round(A); return ((await probe.chatOnServer(app, id) || {}).asides || []).some(x => dismissed.includes(x.id) && 'dismissed' in x); });
  // The laptop, offline, names the chat as it did before; the phone adds a question meanwhile. The merge is the same as
  // the one dismissed, so its aside has the same id, and the dismissal wins.
  await offline(A);
  try {
    await rename(A, id, 'Tulips from the laptop');
    await B.sl(id => window.__sl.openChat(id), id);
    await B.say('say: Tulips are tall.'); await B.reply(/Tulips are tall/);
    await until('the phone\'s question on the server', async () => { await round(B); return JSON.stringify(await probe.chatOnServer(app, id)).includes('Tulips are tall'); });
  } finally { await online(A); }
  await until('the merge on the laptop', async () => { await round(A); return JSON.stringify(await chatOf(A, id)).includes('Tulips are tall'); });
  assert.equal(await titleOf(A, id), 'Tulips from the phone');
  assert.deepEqual(liveIn(await chatOf(A, id)), [], 'the dismissed aside does not come back');
  await sleep(500);
  assert.equal(await shown(chip(A)), false, 'no chip');
});

// A change of the settings on device u, saved as a person's change is: fn(S) runs in the page, then the save.
const change = (u, fn, arg) => u.sl(fn, arg).then(() => u.sl(() => window.__sl.saveSettings()));
const settingsOf = u => u.sl(() => JSON.parse(JSON.stringify(window.__sl.S)));
const LAPTOP_KEY = 'sk-test-laptop-key-0000-a1b2', PHONE_KEY = 'sk-test-phone-key-0000-c3d4';
// The section of Settings › Data controls, by the name a screen reader reads for it.
const section = u => u.page.getByRole('region', { name: /^Kept aside/ });

test('a text setting changed on both: Kept aside on Data controls with Use and Dismiss; a key shows only its last 4 characters', async () => {
  await rounds(A, B);
  await offline(A);
  try {
    await change(A, ([k]) => { const S = window.__sl.S; S.name = 'Ada on the laptop'; S.keys.openai = k; }, [LAPTOP_KEY]);
    await change(B, ([k]) => { const S = window.__sl.S; S.name = 'Ada on the phone'; S.keys.openai = k; }, [PHONE_KEY]);
    await until('the phone\'s settings on the server', async () => { await round(B); const s = await probe.settingsOnServer(app); return s && s.name === 'Ada on the phone'; });
  } finally { await online(A); }
  await until('the merge on the laptop', async () => { await round(A); return (await settingsOf(A)).name === 'Ada on the phone'; });
  assert.equal((await settingsOf(A)).keys.openai, PHONE_KEY, 'the phone\'s key stands');

  await A.sl(() => window.__sl.openSettingsTab('data'));
  const sec = section(A);
  await sec.waitFor({ timeout: 10000 });
  const text = await sec.innerText();
  assert.ok(text.includes('Your name') && text.includes('“Ada on the laptop”'), 'the name kept aside: ' + text);
  assert.ok(text.includes('OpenAI key') && text.includes('…a1b2'), 'the key kept aside, by its last 4 characters: ' + text);
  // Nothing of the key but its last 4 characters is on the page: not in the text, not in what a screen reader reads.
  const said = await sec.evaluate(n => n.innerText + ' ' + [...n.querySelectorAll('*')].map(e => [e.getAttribute('aria-label'), e.title].join(' ')).join(' '));
  assert.ok(!said.includes(LAPTOP_KEY.slice(0, -4)) && !said.includes('0000'), 'no more of the key than its last 4 characters: ' + said);

  await sec.getByRole('button', { name: 'Use Your name: “Ada on the laptop”', exact: true }).click();
  assert.equal((await settingsOf(A)).name, 'Ada on the laptop', 'Use puts the name back here');
  await until('the laptop\'s name on the server and on the phone', async () => {
    await round(A); await round(B);
    const s = await probe.settingsOnServer(app);
    return s && s.name === 'Ada on the laptop' && (await settingsOf(B)).name === 'Ada on the laptop';
  });

  await sec.getByRole('button', { name: 'Dismiss OpenAI key: …a1b2', exact: true }).click();
  await until('the list empty', async () => (await sec.innerText()).includes('Nothing is kept aside'), 5000);
  const S = await settingsOf(A);
  assert.equal(S.keys.openai, PHONE_KEY, 'Dismiss leaves the key that stands');
  assert.deepEqual((S.asides || []).filter(x => !('dismissed' in x)), [], 'nothing left kept aside');

  // The same merge again: the laptop, offline, has its key once more; the phone changes something else meanwhile. The
  // key's aside has the id of the one dismissed, and stays dismissed. Changed with the repair of the no-function-lost
  // lens: a live tab now merges on the copy it last synced, so that a key changed only here would simply stand; the
  // laptop is reloaded in between, and the merge after a reload has no base, as the first one: the same merge.
  await offline(A);
  try {
    await change(A, ([k]) => { window.__sl.S.keys.openai = k; }, [LAPTOP_KEY]);
    await change(B, () => { window.__sl.S.fileHint = !window.__sl.S.fileHint; });
    await until('the phone\'s change on the server', async () => { await round(B); const s = await probe.settingsOnServer(app); return s && s.fileHint === (await settingsOf(B)).fileHint; });
    await A.page.reload(); await A.page.waitForFunction(() => window.__sl && window.__sl.sync && window.__sl.S);
  } finally { await online(A); }
  await until('the merge on the laptop', async () => { await round(A); return (await settingsOf(A)).keys.openai === PHONE_KEY; });
  assert.deepEqual(((await settingsOf(A)).asides || []).filter(x => !('dismissed' in x)), [], 'the dismissed key does not come back');
  await A.sl(() => window.__sl.openSettingsTab('data'));
  await sec.waitFor({ timeout: 10000 });
  assert.ok(!(await sec.innerText()).includes('…a1b2'), 'nor in the list');
  await A.page.keyboard.press('Escape');
  await A.page.waitForFunction(() => !document.getElementById('settings').open);
});

// What has the focus, as a screen reader names it: its role and its name (aria-label, else its text).
const focused = u => u.page.evaluate(() => {
  const a = document.activeElement;
  return { tag: a.tagName, name: (a.getAttribute('aria-label') || a.textContent || '').trim(), expanded: a.getAttribute('aria-expanded'), popup: a.getAttribute('aria-haspopup') };
});

test('each control is reachable by keyboard, with the name a screen reader reads', async () => {
  for (const u of [A, B]) if (await u.sl(() => document.getElementById('settings').open)) { await u.page.keyboard.press('Escape'); await u.page.waitForFunction(() => !document.getElementById('settings').open); }
  const id = await chatOn(A, 'say: Lilies are white.', /Lilies are white/);
  await until('the chat on the phone', async () => { await round(B); return holds(B, id); });
  await namedOnBoth(id, 'Lilies from the laptop', 'Lilies from the phone');
  await until('the chip', () => shown(A.page.getByRole('button', { name: 'Kept aside: 1', exact: true })), 15000);

  // From the title of the chat, Tab reaches the chip: a button that says it opens a dialog.
  await A.page.focus('#topTitleBtn');
  await A.page.keyboard.press('Tab');
  assert.deepEqual(await focused(A), { tag: 'BUTTON', name: 'Kept aside: 1', expanded: 'false', popup: 'dialog' });
  // Enter opens the list; the focus is on its first Use.
  await A.page.keyboard.press('Enter');
  const pop = A.page.getByRole('dialog', { name: 'Kept aside' });
  await pop.waitFor({ timeout: 5000 });
  assert.equal((await focused(A)).name, 'Use Title: “Lilies from the laptop”');
  assert.equal(await chip(A).getAttribute('aria-expanded'), 'true');
  await A.page.keyboard.press('Tab');
  assert.equal((await focused(A)).name, 'Dismiss Title: “Lilies from the laptop”');
  await A.page.keyboard.press('Shift+Tab');
  assert.equal((await focused(A)).name, 'Use Title: “Lilies from the laptop”');
  // Esc closes it, and the focus is back on the chip.
  await A.page.keyboard.press('Escape');
  await pop.waitFor({ state: 'hidden', timeout: 5000 });
  assert.deepEqual(await focused(A), { tag: 'BUTTON', name: 'Kept aside: 1', expanded: 'false', popup: 'dialog' });
  // Space opens it again; Tab and Enter dismiss. With nothing left the chip goes, and the focus is on the title.
  await A.page.keyboard.press(' ');
  await pop.waitFor({ timeout: 5000 });
  await A.page.keyboard.press('Tab'); await A.page.keyboard.press('Enter');
  await until('the chip gone', async () => !(await shown(chip(A))), 5000);
  assert.equal(await A.page.evaluate(() => document.activeElement.id), 'topTitleBtn', 'the focus on the title of the chat');
  assert.equal(await titleOf(A, id), 'Lilies from the phone');

  // Settings › Data controls: the section is named by its heading, its list by the section, and its buttons by what
  // they do to which value. Tab goes from Use to Dismiss; Enter on Dismiss takes the row away, and the focus stays in
  // the section, on the line that says nothing is left.
  await rounds(A, B);
  await offline(A);
  try {
    await change(A, () => { window.__sl.S.system = 'Answer in short sentences.'; });
    await change(B, () => { window.__sl.S.system = 'Answer in long sentences.'; });
    await until('the phone\'s instructions on the server', async () => { await round(B); const s = await probe.settingsOnServer(app); return s && s.system === 'Answer in long sentences.'; });
  } finally { await online(A); }
  await until('the merge on the laptop', async () => { await round(A); return (await settingsOf(A)).system === 'Answer in long sentences.'; });
  await A.sl(() => window.__sl.openSettingsTab('data'));
  const sec = section(A);
  await sec.waitFor({ timeout: 10000 });
  assert.equal(await sec.getByRole('table', { name: /^Kept aside/ }).count(), 1, 'the list is named by its section');
  const use = sec.getByRole('button', { name: 'Use Instructions for every chat: “Answer in short sentences.”', exact: true });
  await use.focus();
  await A.page.keyboard.press('Tab');
  assert.equal((await focused(A)).name, 'Dismiss Instructions for every chat: “Answer in short sentences.”');
  await A.page.keyboard.press('Enter');
  await until('the row gone', async () => (await sec.innerText()).includes('Nothing is kept aside'), 5000);
  assert.equal(await sec.evaluate(n => n.contains(document.activeElement)), true, 'the focus stays in the section');
  assert.match((await focused(A)).name, /^Nothing is kept aside/);
  await A.page.keyboard.press('Escape');
  await A.page.waitForFunction(() => !document.getElementById('settings').open);
});

/* ================= step U2b: notices, the shape of a chat, the chat menu ================= */

// An older page of the same person: an unlabelled request, as the page before Release 1 sends it, with plain node http.
const oldPageAsks = () => new Promise((resolve, reject) => {
  http.get(`http://127.0.0.1:${app.apiPort}/api/sync?since=0`, r => { r.resume(); r.on('end', () => resolve(r.statusCode)); }).on('error', reject);
});
// Every text the toast of u shows from now on (until the page loads again), in order.
const watchToasts = u => u.page.evaluate(() => {
  const t = document.getElementById('toast'); window.__toasts = [];
  new MutationObserver(() => window.__toasts.push(t.textContent)).observe(t, { childList: true, characterData: true, subtree: true });
});
const toastsOf = u => u.page.evaluate(() => window.__toasts || []);
const OLD_NOTICE = /^An older version of the page was used with this account at (.+) on another device or tab\. Reload it there\.$/;

test('an unlabelled request in the last 24 hours (sent with plain node http, as an old page): the notice, once', async () => {
  await rounds(A, B);
  await watchToasts(A); await watchToasts(B);
  assert.equal(await oldPageAsks(), 200, 'the old page syncs');
  const seen = (await probe.serverCopy(app)).oldSeen;
  assert.ok(seen > Date.now() - 60e3, 'the server saw it');
  const at = await A.sl(t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), seen);
  for (const u of [A, B]) {
    await until('the notice', async () => { await round(u); return (await toastsOf(u)).some(t => OLD_NOTICE.test(t)); }, 20000);
    assert.equal((await toastsOf(u)).find(t => OLD_NOTICE.test(t)).match(OLD_NOTICE)[1], at, 'the time it was seen');
  }
  // The same old page asks again a moment later, and the pulls go on: no second notice.
  await sleep(1500);
  assert.equal(await oldPageAsks(), 200);
  for (let i = 0; i < 3; i++) await rounds(A, B);
  for (const u of [A, B]) assert.equal((await toastsOf(u)).filter(t => OLD_NOTICE.test(t)).length, 1, 'once');
  // A reload of the page does not tell it again.
  await A.page.reload(); await A.ready();
  await watchToasts(A);
  for (let i = 0; i < 3; i++) await round(A);
  assert.deepEqual((await toastsOf(A)).filter(t => OLD_NOTICE.test(t)), [], 'not again after a reload');
});

test('a chat on the server whose messages are not objects with a content list is not taken, and the page keeps working', async () => {
  const phone = probe.asDevice(app, 'phone-of-odd-shapes'), t = Date.now();
  const of = (id, title, messages) => ({ id, title, pinned: false, createdAt: t, updatedAt: t, messages });
  const odd = [of('chat-shape-null', 'Odd: a message that is null', [null]),
    of('chat-shape-text', 'Odd: content that is a text', [{ role: 'user', content: 'Hyacinths as a line of text' }]),
    of('chat-shape-word', 'Odd: a message that is a text', ['Hyacinths in a word'])];
  const good = of('chat-shape-good', 'Hyacinths', [{ role: 'user', content: [{ type: 'text', text: 'Hyacinths smell sweet.' }] }]);
  for (const c of [...odd, good]) await phone.put(c);
  await until('the good chat here', async () => { await round(A); return holds(A, good.id); });
  for (const c of odd) assert.equal(await holds(A, c.id), false, `${c.title}: not taken`);
  assert.equal(await A.sl(() => window.__sl.sync.state()), 'ok', 'sync goes on');
  // The search finds the good chat, and the list holds it.
  await A.page.fill('#search', 'Hyacinths');
  await until('the chat found', async () => (await A.page.locator('#chatList .chat-link', { hasText: 'Hyacinths' }).count()) === 1, 5000);
  await A.page.fill('#search', '');
  // The page starts again with what it holds, and the next pulls take none of them either.
  await A.page.reload(); await A.ready();
  for (let i = 0; i < 2; i++) await round(A);
  assert.deepEqual(await A.sl(ids => ids.filter(id => window.__sl.chats.some(c => c.id === id)), [...odd, good].map(c => c.id)), [good.id]);
  // Another chat from the phone still comes: the odd ones hold nothing up.
  const after = of('chat-shape-after', 'After the odd ones', [{ role: 'user', content: [{ type: 'text', text: 'Tulips come next.' }] }]);
  await phone.put(after);
  await until('the next chat here', async () => { await round(A); return holds(A, after.id); });
});

test('the icon of Download as Markdown is level with the other lines', async () => {
  const id = await chatOn(A, 'say: Daffodils are yellow.', /Daffodils are yellow/);
  await A.sl(id => window.__sl.openChat(id), id);
  await A.page.click('#topTitleBtn');
  await A.page.locator('.menu', { hasText: 'Download as Markdown' }).waitFor({ timeout: 5000 });
  const lines = await A.page.locator('.menu button').evaluateAll(bs => bs.map(b => {
    const icon = b.querySelector(':scope > svg'), label = b.querySelector(':scope > span');
    const r = x => x && x.getBoundingClientRect();
    return { name: label.firstChild.textContent.trim(), icon: icon ? [r(icon).left, r(icon).width] : null, text: r(label).left };
  }));
  await A.page.keyboard.press('Escape');
  const md = lines.find(l => l.name === 'Download as Markdown'), word = lines.find(l => l.name === 'Download as Word');
  assert.ok(md && word, JSON.stringify(lines));
  const off = lines.filter(l => l.icon && (Math.abs(l.text - word.text) > 0.25 || Math.abs(l.icon[0] - word.icon[0]) > 0.25 || Math.abs(l.icon[1] - word.icon[1]) > 0.25));
  assert.deepEqual(off, [], 'every line with an icon has it, and its words, where the others have them');
});

// IMPROVE1 note (12), errors-4. The Sleutel server answers every request of this device with an error of its own: a 500
// of the API, the 502 page nginx gives while the API starts again, a 503. The device's connection is fine, so the line on
// the Account page and the words under the name in the sidebar name the server, never 'Offline.' (which sent the person to
// check a connection that works). Plain offline still says Offline. Seen failing before the cure: for each of the three
// '#syncState' said 'Offline. 1 change is only on this device.' and '#userState' 'Offline. Changes sync later' (the
// probes errors/p2-site-key-and-sync and verify2/v2-chat-errors 'errors-4' of the review of 05d7843 saw the same).
const NGINX_502 = '<html>\r\n<head><title>502 Bad Gateway</title></head>\r\n<body>\r\n<center><h1>502 Bad Gateway</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n';
const apiOfPage = url => url.pathname.startsWith('/api/');
const syncLines = u => u.sl(() => ({ sync: document.getElementById('syncState').textContent, user: document.getElementById('userState').textContent }));
// The words under the name in the sidebar as they are drawn: all of them in sight (on two lines when they need it, never
// cut off with an ellipsis), and in the title of the line for a pointer that rests on it.
const userLine = u => u.page.evaluate(() => { const s = document.getElementById('userState'); return { cut: s.scrollWidth > s.clientWidth + 1, wide: s.clientWidth > 0, title: s.title === s.textContent }; });
test('a Sleutel server that fails (a 500, a 502 page of nginx, a 503) is named on the sync line and under the name, never Offline', async () => {
  const id = await chatOn(A, 'say: Tulips are red.', /Tulips are red/);
  await A.sl(id => window.__sl.openChat(id), id);
  for (const [status, contentType, body] of [[500, 'application/json', '{"error":"Internal error"}'], [502, 'text/html', NGINX_502], [503, 'text/html', '<html><body>503 Service Temporarily Unavailable</body></html>']]) {
    const answer = r => r.fulfill({ status, contentType, body });
    await A.page.route(apiOfPage, answer);
    try {
      await rename(A, id, `Tulips while the server answers ${status}`);
      await A.sl(() => window.__sl.sync.push());
      const seen = await until(`the line after a ${status}`, async () => { const l = await syncLines(A); return A.sl(() => window.__sl.sync.state()).then(s => s === 'offline' && l); }, 10000);
      assert.ok(!seen.sync.startsWith('Offline.'), `${status}: the line does not say Offline: ${seen.sync}`);
      assert.equal(seen.sync, `The Sleutel server is not answering right now (error ${status}). 1 change is only on this device. Sleutel tries again every 20 seconds.`);
      assert.equal(seen.user, 'Server not answering. Changes sync later');
      // Review of part 4 (person): these words were cut to 'Server not answering. Chang…' at every width, so the half that
      // says nothing is lost could not be read, and the line had no title. Seen failing before the cure: cut true and
      // title false at 1280 px (the sidebar is as wide at 360 px, see the next test).
      assert.deepEqual(await userLine(A), { cut: false, wide: true, title: true }, `${status}: the words under the name are all in sight`);
    } finally { await A.page.unroute(apiOfPage, answer); }
    await until(`everything on the server after the ${status}`, async () => { await round(A); return /^Everything is on the server/.test((await syncLines(A)).sync); });
    assert.notEqual((await syncLines(A)).user, 'Server not answering. Changes sync later', 'the words under the name are back once a round ended well');
  }
  // Only the upload fails (the API answers 500 to the batch, as when its disk fails): the pull of the round went well, and
  // the line still names the server, from the status of the batch's answer. A 507 is the server that answered but has no
  // room: the sync line says so, and the words under the name do not say the server is not answering (review of part 4,
  // server-and-privacy: seen failing before the cure with 'Server not answering. Changes sync later' for the 507, where a
  // 413 said 'Offline. Changes sync later').
  const batchOnly = url => url.pathname === '/api/batch';
  for (const [status, body, sync, user] of [
    [500, '{"error":"Internal error"}', 'The Sleutel server is not answering right now (error 500). 1 change is only on this device. Sleutel tries again every 20 seconds.', 'Server not answering. Changes sync later'],
    // Changed on purpose by IMPROVE3 (a full disk now answers 507 too): the words under the name said 'Offline. Changes sync later'.
    [507, '{"error":"The server has no room left."}', 'The server did not take the last upload, as it has no room left; trying again. 1 change is only on this device.', 'Server has no room. Changes sync later'],
  ]) {
    const failBatch = r => r.fulfill({ status, contentType: 'application/json', body });
    await A.page.route(batchOnly, failBatch);
    try {
      await rename(A, id, `Tulips while the upload gets a ${status}`);
      await A.sl(() => window.__sl.sync.push());
      const seen = await until(`the line after the batch got a ${status}`, async () => { const l = await syncLines(A); return A.sl(() => window.__sl.sync.state()).then(s => s === 'offline' && l); }, 10000);
      assert.deepEqual([seen.sync, seen.user], [sync, user], `the batch got a ${status}`);
    } finally { await A.page.unroute(batchOnly, failBatch); }
    await until(`everything on the server after the batch's ${status}`, async () => { await round(A); return /^Everything is on the server/.test((await syncLines(A)).sync); });
  }
  // No network at all: Offline, as before.
  await A.ctx.setOffline(true);
  try {
    await rename(A, id, 'Tulips while offline');
    await A.sl(() => window.__sl.sync.push());
    const seen = await until('the offline line', async () => { const l = await syncLines(A); return l.sync.startsWith('Offline.') && l; }, 10000);
    assert.equal(seen.sync, 'Offline. 1 change is only on this device.');
    assert.equal(seen.user, 'Offline. Changes sync later');
  } finally { await A.ctx.setOffline(false); }
  await until('everything on the server once online', async () => { await round(A); return /^Everything is on the server/.test((await syncLines(A)).sync); });
});

// The same words on a phone, 360 px wide, in the sidebar it opens: all in sight, on two lines (review of part 4, person:
// seen failing before the cure with cut true, 184 px shown of 241, and no title).
test('on a phone the words under the name while the server answers 502 are all in sight, on two lines', async () => {
  const u = await open(app, { viewport: { width: 360, height: 740 }, context: { hasTouch: true, isMobile: true } });
  const answer = r => r.fulfill({ status: 502, contentType: 'text/html', body: NGINX_502 });
  try {
    await u.page.route(apiOfPage, answer);
    await u.sl(() => window.__sl.sync.push()).catch(() => {});
    await until('the words of a failing server under the name', async () => (await syncLines(u)).user === 'Server not answering. Changes sync later', 15000);
    await u.page.click('#openSide');
    await until('the sidebar', () => u.page.evaluate(() => document.getElementById('userState').getBoundingClientRect().right > 0));
    const line = await userLine(u), lines = await u.page.evaluate(() => { const s = document.getElementById('userState'); return Math.round(s.getBoundingClientRect().height / parseFloat(getComputedStyle(s).lineHeight)); });
    assert.deepEqual(line, { cut: false, wide: true, title: true });
    assert.equal(lines, 2, 'on two lines');
  } finally { await u.page.unroute(apiOfPage, answer).catch(() => {}); await u.close(); }
});

// errors-10, pinned: a change made offline goes up as soon as the network is back (core/sync.js keepInStep hears 'online'
// and pulls; a pull that ends well pushes at once), not at the next 20-second try. This is on main already: the test
// passed at once on da91658.
test('a change made offline is on the server within 3 seconds of the network coming back', async () => {
  const id = await chatOn(A, 'say: Lilies are white.', /Lilies are white/);
  await A.sl(id => window.__sl.openChat(id), id);
  await A.ctx.setOffline(true);
  try {
    await rename(A, id, 'Lilies named offline');
    await A.sl(() => window.__sl.sync.push());
    await until('the offline line', async () => (await syncLines(A)).sync.startsWith('Offline.'), 10000);
  } finally { await A.ctx.setOffline(false); }
  const back = Date.now();
  await until('everything on the server within 3 s', async () => /^Everything is on the server/.test((await syncLines(A)).sync), 3000);
  assert.ok(Date.now() - back <= 3200, 'within 3 seconds');
  assert.equal((await probe.chatOnServer(app, id) || {}).title, 'Lilies named offline', 'the new name is on the server');
});

// IMPROVE5 note (9), errors-1 of the review of 1b71d6a. What stands in front of the Sleutel server (the rate limit of
// nginx or Cloudflare, a firewall) answers the sync of this device with a page of 429, then of 403, while the device is
// online all along. The line on the Account page and the words under the name say that the Sleutel server refused, never
// 'Offline.', and once the server answers again the line is back to 'Everything is on the server'. Seen failing before
// the cure: '#syncState' said 'Offline. 1 change is only on this device.' and '#userState' 'Offline. Changes sync later'
// for both (the probes errors/p1-sync-4xx and verify1/v-errors1 of the review saw the same).
test('a Sleutel server that refuses the sync (a page of 429 or 403 in front of it) is named on the sync line and under the name, never Offline', async () => {
  const id = await chatOn(A, 'say: Irises are blue.', /Irises are blue/);
  await A.sl(id => window.__sl.openChat(id), id);
  await A.sl(() => window.__sl.openSettingsTab('account'));
  await A.page.waitForSelector('#syncNow');
  const syncOfPage = url => url.pathname === '/api/sync' || url.pathname === '/api/batch';
  try {
    for (const [status, body, sync, user] of [
      [429, '<html><body><h1>429 Too Many Requests</h1></body></html>', 'The Sleutel server is refusing requests for a moment (error 429). 1 change is only on this device. Sleutel tries again every 20 seconds.', 'Server busy. Changes sync later'],
      [403, '<html><body>Access denied</body></html>', 'The Sleutel server refused to sync (error 403). 1 change is only on this device. Sleutel tries again every 20 seconds.', 'Server refused. Changes sync later'],
    ]) {
      const answer = r => r.fulfill({ status, contentType: 'text/html', body });
      await A.page.route(syncOfPage, answer);
      try {
        await rename(A, id, `Irises while the server answers ${status}`);
        await A.page.click('#syncNow');
        const seen = await until(`the line after a ${status}`, async () => { const l = await syncLines(A); return A.sl(() => window.__sl.sync.state()).then(s => s === 'offline' && l); }, 10000);
        assert.ok(!seen.sync.startsWith('Offline.'), `${status}: the line does not say Offline: ${seen.sync}`);
        assert.deepEqual([seen.sync, seen.user], [sync, user], `the sync got a page of ${status}`);
        assert.equal(await A.page.evaluate(() => navigator.onLine), true, 'the device is online all along');
        assert.deepEqual(await userLine(A), { cut: false, wide: true, title: true }, `${status}: the words under the name are all in sight`);
      } finally { await A.page.unroute(syncOfPage, answer); }
      await A.page.click('#syncNow');
      await until(`everything on the server after the ${status}`, async () => { await round(A); return /^Everything is on the server/.test((await syncLines(A)).sync); });
      assert.ok(!/^Server (busy|refused)\./.test((await syncLines(A)).user), 'the words under the name are back once a round ended well');
    }
  } finally { await A.page.evaluate(() => { const d = document.getElementById('settings'); if (d && d.open) d.close(); }); }
});

// IMPROVE5 step 3, the fix round of note (9) (the person checker's finding): while the sync line names a Sleutel server
// that refuses the sync (a page of 403 in front of it) or that does not answer properly (a 502 page of nginx), the
// question of Sign out says why the changes are not on the server in the same way, not that the server cannot be
// reached; Stay signed in keeps everything. No answer at all keeps 'the server cannot be reached' (sync-signout.test.js).
// Seen failing before the cure: '1 change is not on the server yet (the server cannot be reached). …' for both.
test('while the Sleutel server refuses the sync or fails, the question of Sign out says so, not that it cannot be reached', async () => {
  const id = await chatOn(A, 'say: Poppies are red.', /Poppies are red/);
  const syncOfPage = url => url.pathname === '/api/sync' || url.pathname === '/api/batch';
  try {
    for (const [status, body, why] of [[403, '<html><body>Access denied</body></html>', 'the Sleutel server refuses to sync for now'],
      [502, NGINX_502, 'the Sleutel server is not answering']]) {
      const answer = r => r.fulfill({ status, contentType: 'text/html', body });
      await A.page.route(syncOfPage, answer);
      try {
        await rename(A, id, `Poppies while the server answers ${status}`);
        await A.sl(() => window.__sl.sync.push());
        await until(`the sync to stop on the ${status}`, () => A.sl(() => window.__sl.sync.state() === 'offline'), 10000);
        await A.sl(() => window.__sl.openSettingsTab('account'));
        await A.page.click('#signOut');
        await A.page.waitForSelector('#confirm[open]');
        assert.equal(await A.page.textContent('#cfTitle'), 'Sign out?');
        await A.page.click('#cfYes');
        await until('the question of what is not on the server', () => A.page.evaluate(() => document.getElementById('confirm').open && document.getElementById('cfTitle').textContent === 'Not everything is on the server').catch(() => false));
        assert.equal(await A.page.textContent('#cfText'), `1 change is not on the server yet (${why}). Signing out removes it from this browser.`, `the server answered ${status}`);
        await A.page.click('#cfNo');
        assert.equal(await A.page.evaluate(() => localStorage.getItem('sleutel.account')), app.email, 'still signed in');
        // A setting of the account saved meanwhile waits on this device until the server takes it, not until it can be
        // reached. Seen failing before the cure: 'Saved on this device. It syncs when your server can be reached.'
        await A.sl(() => window.__sl.openSettingsTab('general'));
        await A.page.waitForSelector('#settings[open] #fFiles');
        await A.page.click('#fFiles');
        await until('the foot of Settings', async () => /^Saved on this device\./.test(await A.page.textContent('#setFootNote')), 5000);
        assert.equal(await A.page.textContent('#setFootNote'), 'Saved on this device. It syncs once your server takes changes again.', `the server answered ${status}`);
        await A.page.click('#fFiles');
      } finally { await A.page.unroute(syncOfPage, answer); }
      await until(`everything on the server after the ${status}`, async () => { await round(A); return /^Everything is on the server/.test((await syncLines(A)).sync); });
    }
  } finally { await A.page.evaluate(() => { for (const d of ['confirm', 'settings']) { const x = document.getElementById(d); if (x && x.open) x.close(); } }); }
});

test('the pages logged no errors', () => {
  const real = l => l.filter(e => !/Failed to load resource/.test(e));
  assert.deepEqual([real(A.errors), real(B.errors)], [[], []]);
});
