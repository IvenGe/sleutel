'use strict';
// The version of Sleutel on the server and its updates from GitHub (web/app/ui/version.js): two rows in Settings ›
// General › This app, and a notice with Reload when the server has a newer page than the one that is open. The server
// writes what they show (install.sh and sleutel-update): /version.json, the version that runs, and /update.json, what the
// last run of the updater found and did. A page that install.sh put on a server loads its scripts from /app/<version>/;
// here that is played with routes, as are the two files. With a Sleutel of its own (see lib.js):
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/version.test.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');
const { stack, open, done, sleep, ROOT } = require('./lib');

const COMPUTER = { width: 1280, height: 860 }, PHONE = { width: 390, height: 844 };
const V = '0123456789ab', NEWER = 'fedcba987654';            // the version of the page that is open, and a newer one
const C1 = '1a2b3c4' + 'd'.repeat(33), C2 = '2b3c4d5' + 'e'.repeat(33), C3 = '3c4d5e6' + 'f'.repeat(33);
let app, ui;
const extra = [];                                            // the other tabs a test opened, closed at the end
before(async () => { app = await stack(); ui = await open(app, { viewport: COMPUTER }); });
after(async () => { for (const u of extra) await u.close().catch(() => {}); if (ui) await ui.close(); if (app) await app.stop(); await done(); });

// What the server has: an object (served as JSON), 'page' (what nginx answers for a file it does not have: the page
// itself, from try_files), 'hang' (no answer comes, and the request does not fail either) or null (404, as the test
// server answers).
const files = { version: null, update: null };
const INDEX = fs.readFileSync(path.join(ROOT, 'index.html'));
// The two files for the tabs of a context; asked counts how often each was asked for.
async function serveFiles(ctx) {
  const asked = { version: 0, update: 0 };
  await ctx.route(u => /^\/(version|update)\.json$/.test(new URL(u).pathname), async route => {
    const name = new URL(route.request().url()).pathname.slice(1, -5), f = files[name];
    asked[name]++;
    if (f === 'hang') return;
    if (f === 'page') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: INDEX });
    if (f == null) return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(f) });
  });
  return asked;
}
// The page as install.sh puts it on a server: its scripts under /app/<v>/, and index.html pointing there.
async function versioned(ctx, v = V) {
  await ctx.route(u => new URL(u).pathname === '/', async route => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()).replace(/\b(href|src)="\/app\//g, `$1="/app/${v}/`) });
  });
  await ctx.route(u => new URL(u).pathname.startsWith(`/app/${v}/`), async route => {
    const u = new URL(route.request().url()); u.pathname = u.pathname.replace(`/app/${v}/`, '/app/');
    await route.fulfill({ response: await route.fetch({ url: u.href }) });
  });
}
// A tab on such a page. clock: the time of the tab is the test's to move on (Playwright's clock), from its start.
async function tab({ viewport = COMPUTER, context = {}, version = V, clock = false } = {}) {
  const u = await open(app, { viewport, context }); extra.push(u);
  const asked = await serveFiles(u.ctx);
  if (version) await versioned(u.ctx, version);
  if (clock) await u.page.clock.install();
  await u.reload();
  for (const k of Object.keys(asked)) asked[k] = 0;
  return Object.assign(u, { asked });
}

const ver = (o = {}) => ({ app: NEWER, commit: C1, at: '2026-12-09T14:05:00Z', ...o });
// A status as sleutel-update writes it; times in minutes before now (the now of the tab).
async function status(u, o = {}, { checked = 12, updated = null } = {}) {
  const now = await u.sl(() => Date.now()), at = m => new Date(now - m * 60000).toISOString().replace(/\.\d+Z$/, 'Z');
  return { auto: true, when: 'hourly', remote: 'https://github.com/IvenGe/sleutel.git', branch: 'main', installed: C1, latest: C1,
    checkedAt: at(checked), updatedAt: updated == null ? null : at(updated), result: 'up-to-date', message: 'Up to date: 1a2b3c4 is the newest version on main.', failed: null, ...o };
}
const openGeneral = u => u.sl(() => window.__sl.openSettingsTab('general'));
// Fills General anew (as when it is shown) and waits until its boxes are filled.
const refill = u => u.sl(() => window.__sl.refreshPart('setVersion'));
const closeSettings = u => u.page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
// The rows of the version and the updates: [name, line] each.
const rows = u => u.page.evaluate(() => [...document.querySelectorAll('#setVersion .set-row')].map(r => [r.querySelector('.set-row-name').textContent, r.querySelector('.set-row-desc').textContent]));
// General › This app as it shows: its heading and the text of its rows, or null while it is left out.
const thisApp = u => u.page.evaluate(() => {
  const b = document.getElementById('setInstall'), s = b && b.closest('.set-section');
  return s && !s.hidden && s.getClientRects().length ? [s.querySelector('.set-section-title').textContent, ...[...s.querySelectorAll('.set-row')].map(r => r.innerText.replace(/\s+/g, ' ').trim())] : null;
});
const INSTALL_ROW = 'Install as an app Sleutel opens in its own window and also works without a connection. Install';
// The page is shown again: a check of the server's version.
const shownAgain = u => u.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
// The notice: its words (null while there is none), its buttons, and the element with the focus.
const notice = u => u.page.evaluate(() => {
  const n = document.getElementById('verNote'), said = n && n.querySelector('[role=status]');
  const words = said ? said.textContent.trim() : '';
  return { words: words || null, buttons: n ? [...n.querySelectorAll('button')].map(b => b.textContent.trim() || b.getAttribute('aria-label')) : [], focus: document.activeElement && (document.activeElement.id || document.activeElement.tagName) };
});
async function until(what, fn, ms = 20000) {
  for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('waited for ' + what); await sleep(100); }
}
// The page looks once at a time (ui/version.js look): while the answer to a look has not been taken in, being shown
// again asks nothing. The test counts a look when its request is sent, and under load the answer can take longer to be
// read than the test takes to come to its next step: it waits until the look is done (lookUnderWay, from the test hook).
const lookDone = (u, what = 'the look done') => until(what, () => u.sl(() => !window.__sl.lookUnderWay()));
// Shown again once the look before is done: a new look, whose answer is taken in before this gives.
async function lookAgain(u, what = 'asked again') {
  await lookDone(u, 'the look before done');
  const n = u.asked.version;
  await shownAgain(u);
  await until(what, () => u.asked.version > n);
  await lookDone(u);
}
const real = errors => errors.filter(e => !/Failed to load resource/.test(e));
const when = (u, at) => u.page.evaluate(t => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }), at);

test('a page without a version of its own (served from the repository) asks the server for nothing, and nothing of this shows; the same page from a version folder does ask', async () => {
  files.version = ver(); files.update = await status(ui);
  const u = await tab({ version: null });
  await shownAgain(u); await sleep(500);
  await openGeneral(u); await refill(u);
  assert.deepEqual(u.asked, { version: 0, update: 0 });
  assert.deepEqual(await rows(u), []);
  assert.deepEqual(await thisApp(u), ['This app', INSTALL_ROW]);
  assert.equal((await notice(u)).words, null);
  assert.deepEqual(real(u.errors), []);
  // The same files and the same page, with its scripts under /app/<version>/ as install.sh puts them: it asks.
  const w = await tab();
  await lookAgain(w, 'the server was asked');
  await openGeneral(w); await refill(w);
  assert.deepEqual((await rows(w)).map(r => r[0]), ['Version', 'Updates']);
  assert.deepEqual(real(w.errors), []);
});

test('without the two files nothing of this shows and nothing fails: not when they are missing, nor when nginx answers with the page', async () => {
  const u = await tab();
  for (const missing of [null, 'page']) {
    files.version = missing; files.update = missing;
    await openGeneral(u); await refill(u);
    assert.deepEqual(await rows(u), [], String(missing));
    assert.deepEqual(await thisApp(u), ['This app', INSTALL_ROW], 'the install row stays as it was');
    await closeSettings(u);
    await lookAgain(u, 'the server was asked');
    await sleep(300);
    assert.equal((await notice(u)).words, null);
  }
  assert.deepEqual(real(u.errors), []);
  assert.ok(u.errors.every(e => /status of 404/.test(e)), u.errors.join('\n'));
});

test('Version: the commit, when it was installed, and a link to it on GitHub', async () => {
  const u = await tab();
  const mine = (o = {}) => ver({ app: V, ...o });      // the server has the page of this window
  files.update = null;
  files.version = mine();
  await openGeneral(u); await refill(u);
  assert.deepEqual(await rows(u), [['Version', `1a2b3c4, installed ${await when(u, '2026-12-09T14:05:00Z')}. See on GitHub`]]);
  const link = await u.page.locator('#setVersion a').evaluate(a => [a.textContent, a.href, a.target, a.rel]);
  assert.deepEqual(link, ['See on GitHub', 'https://github.com/IvenGe/sleutel/commit/' + C1, '_blank', 'noopener noreferrer']);
  // The section is the one it always was: This app, with the install row above.
  assert.deepEqual((await thisApp(u)).slice(0, 2), ['This app', INSTALL_ROW]);
  // Changes made on the server on top of the commit: no link, as GitHub does not have that version.
  files.version = mine({ commit: C1 + '+local' }); await refill(u);
  assert.deepEqual(await rows(u), [['Version', `1a2b3c4 with changes made on the server, installed ${await when(u, '2026-12-09T14:05:00Z')}.`]]);
  assert.equal(await u.page.locator('#setVersion a').count(), 0);
  // Installed from a copy without git.
  files.version = mine({ commit: null }); await refill(u);
  assert.deepEqual(await rows(u), [['Version', `This server's own copy, installed ${await when(u, '2026-12-09T14:05:00Z')}.`]]);
  assert.equal(await u.page.locator('#setVersion a').count(), 0);
  // The link follows the repository the server updates from, when that is on GitHub; none for another one.
  files.version = mine(); files.update = await status(u, { remote: 'https://github.com/someone/fork.git' }); await refill(u);
  assert.equal(await u.page.locator('#setVersion a').getAttribute('href'), 'https://github.com/someone/fork/commit/' + C1);
  files.update = await status(u, { remote: 'git@github.com:someone/fork.git' }); await refill(u);
  assert.equal(await u.page.locator('#setVersion a').getAttribute('href'), 'https://github.com/someone/fork/commit/' + C1, 'GitHub over ssh');
  for (const remote of ['https://git.example.com/sleutel.git', 'file:///srv/git/sleutel.git', '/srv/git/sleutel.git']) {
    files.update = await status(u, { remote }); await refill(u);
    assert.equal(await u.page.locator('#setVersion a').count(), 0, remote);
  }
  // A window that still runs another page than the server has (the notice was closed, or not seen) says so.
  files.version = ver(); files.update = null; await refill(u);
  assert.deepEqual(await rows(u), [['Version', `1a2b3c4, installed ${await when(u, '2026-12-09T14:05:00Z')}. This window still runs another version: reload it to use this one. See on GitHub`]]);
  // No controls: the page never starts an update.
  assert.equal(await u.page.locator('#setVersion button, #setVersion input, #setVersion select').count(), 0);
  assert.deepEqual(real(u.errors), []);
});

test('Updates: what the last run of the updater found and did, in plain words', async () => {
  const u = await tab();
  files.version = null;
  await openGeneral(u);
  const H = 'Automatic, every hour, from GitHub.';
  const cases = [
    ['up to date', {}, {}, `${H} Last checked 12 minutes ago: up to date.`],
    ['up to date, updated before', {}, { updated: 60 * 50 }, `${H} Last checked 12 minutes ago: up to date. Last updated 2 days ago.`],
    ['daily', { when: 'daily' }, { checked: 60 * 3 }, 'Automatic, daily at about 4:00 server time, from GitHub. Last checked 3 hours ago: up to date.'],
    ['another branch', { branch: 'next' }, {}, `Automatic, every hour, from GitHub (branch next). Last checked 12 minutes ago: up to date.`],
    ['another server', { remote: 'https://git.example.com/sleutel.git' }, {}, 'Automatic, every hour, from git.example.com. Last checked 12 minutes ago: up to date.'],
    ['GitHub over ssh', { remote: 'git@github.com:IvenGe/sleutel.git' }, {}, `${H} Last checked 12 minutes ago: up to date.`],
    ['a folder on the server', { remote: 'file:///srv/git/sleutel.git' }, {}, 'Automatic, every hour, from /srv/git/sleutel.git. Last checked 12 minutes ago: up to date.'],
    ['a folder on the server, as a path', { remote: '/srv/git/sleutel.git' }, {}, 'Automatic, every hour, from /srv/git/sleutel.git. Last checked 12 minutes ago: up to date.'],
    ['updated', { result: 'updated', installed: C2, latest: C2, message: 'Updated from 1a2b3c4 to 2b3c4d5 (everything, install.sh).' }, { checked: 120, updated: 120 }, `${H} Updated to 2b3c4d5 2 hours ago.`],
    ['updated just now', { result: 'updated', installed: C2, latest: C2 }, { checked: 0, updated: 0 }, `${H} Updated to 2b3c4d5 just now.`],
    ['failed, the version before runs', { result: 'failed', latest: C3, failed: C3,
      message: 'The update to 3c4d5e6 (everything) failed: install.sh stopped with exit status 1. The version before, 1a2b3c4, was installed again and runs. 3c4d5e6 is not tried again; a newer version on main is.\nWhat install.sh said last:\nFAILED' }, { checked: 180 },
    `${H} The update to 3c4d5e6 failed 3 hours ago; the version before it runs. It will not be tried again; a newer one will.`],
    ['failed, and the way back too', { result: 'failed', installed: C3, latest: C3, failed: C3,
      message: 'The update to 3c4d5e6 (everything) failed: install.sh stopped with exit status 1. Installing the version before, 1a2b3c4, again failed too (install.sh stopped with exit status 1): run bash install.sh by hand.' }, { checked: 180 },
    `${H} The update to 3c4d5e6 failed 3 hours ago, and putting the version before it back failed too: run install.sh on the server.`],
    // What install.sh said last comes after update.sh's own first line, and is not taken for it.
    ['failed, with lines of install.sh that read like the way back', { result: 'failed', latest: C3, failed: C3,
      message: 'The update to 3c4d5e6 (everything) failed: install.sh stopped with exit status 1. The version before, 1a2b3c4, was installed again and runs. 3c4d5e6 is not tried again; a newer version on main is.\nWhat install.sh said last:\n  FAILED  health: the API failed too\nWhich version ran before was not known to the check\n(All of it: /var/lib/sleutel/update/runs/x.log)' }, { checked: 180 },
    `${H} The update to 3c4d5e6 failed 3 hours ago; the version before it runs. It will not be tried again; a newer one will.`],
    ['failed, and the run that put the version before back was stopped: the next one did it', { result: 'failed', latest: C3, failed: C3,
      message: 'The update to 3c4d5e6 failed, and the run that put the version before back was stopped. 1a2b3c4 was installed again now and runs. 3c4d5e6 is not tried again; a newer version on main is.\n(All of it: /var/lib/sleutel/update/runs/x.log)' }, { checked: 180 },
    `${H} The update to 3c4d5e6 failed 3 hours ago; the version before it runs. It will not be tried again; a newer one will.`],
    ['failed: stopped twice', { result: 'failed', latest: C3, failed: C3,
      message: 'Installing 3c4d5e6 was stopped twice before install.sh ended (a run may take an hour at most), so it is not tried again; a newer version on main is. What install.sh said is in /var/lib/sleutel/update/runs.' }, { checked: 180 },
    `${H} The update to 3c4d5e6 was stopped twice before it was done 3 hours ago, so it will not be tried again; a newer one will.`],
    ['failed, nothing known of what ran before', { result: 'failed', installed: null, latest: C3, failed: C3,
      message: 'The update to 3c4d5e6 (everything) failed: install.sh stopped with exit status 1. Which version ran before was not known, so there is no version to put back; install.sh puts back the containers it could not replace by itself.' }, { checked: 180 },
    `${H} The update to 3c4d5e6 failed 3 hours ago. Which version ran before is not known: run install.sh on the server.`],
    ['skipped: it failed before', { result: 'skipped', latest: C3, failed: C3, message: 'Installing 3c4d5e6, the newest version on main, failed before, so it is not tried again; a newer version will be.' }, {},
      `${H} Last checked 12 minutes ago: the newest version, 3c4d5e6, failed before and is not tried again; a newer one will be.`],
    ['skipped: checked only', { result: 'skipped', latest: C2, message: 'Checked only: 2b3c4d5 is newer than the version that runs (1a2b3c4) and would be installed (everything, install.sh). The next update installs it.' }, {},
      `${H} Last checked 12 minutes ago: 2b3c4d5 is newer and comes with the next update.`],
    ['refused: history rewritten', { result: 'refused', latest: C2, message: 'The newest version on main (2b3c4d5) does not follow from the installed one (1a2b3c4): the history on GitHub was rewritten. Nothing was installed.' }, {},
      `${H} Not updated: GitHub's history no longer builds on this version. Run install.sh on the server to choose.`],
    ['refused: set back', { result: 'refused', latest: C2, message: 'main was set back on GitHub to 2b3c4d5, a version before the one that runs (1a2b3c4). Nothing was installed.' }, {},
      `${H} Not updated: main on GitHub was set back to an older version. Run install.sh on the server to choose.`],
    ['refused: not on the branch', { result: 'refused', latest: C2, message: 'The installed version (1a2b3c4) is not on main of https://github.com/IvenGe/sleutel.git, so whether the newest one (2b3c4d5) follows from it is not known.' }, {},
      `${H} Not updated: the version that runs is not on main on GitHub. Run install.sh on the server to choose.`],
    ['refused: no signature', { result: 'refused', latest: C2, message: '2b3c4d5, the newest version on main, has no signature that git verify-commit accepts with the keys of root (VERIFY=1 in /etc/sleutel/update.env). Nothing was installed.' }, {},
      `${H} Not updated: 2b3c4d5 has no signature that the server accepts.`],
    ['error: GitHub out of reach', { result: 'error', message: 'https://github.com/IvenGe/sleutel.git could not be reached, or has no branch main (git: fatal). Nothing was installed; the next run tries again.' }, {},
      `${H} Could not reach GitHub at the last check (12 minutes ago).`],
    ['error: stopped', { result: 'error', message: 'sleutel-update stopped before it was done (exit status 143). The next run tries again.' }, {},
      `${H} The last update was stopped before it was done (12 minutes ago); the next one tries again.`],
    ['error: the settings', { result: 'error', message: 'WHEN=weekly in /etc/sleutel/update.env must be hourly, daily or off. Nothing was fetched or installed.' }, {},
      `${H} The settings of the updates on the server are wrong, so nothing was checked (12 minutes ago). sleutel-update --status on the server says why.`],
    ['error: INSTALL_ARGS', { result: 'error', message: 'INSTALL_ARGS=--page in /etc/sleutel/update.env may hold --no-dev and nothing else. Nothing was fetched or installed.' }, {},
      `${H} The settings of the updates on the server are wrong, so nothing was checked (12 minutes ago). sleutel-update --status on the server says why.`],
    ['error: not checked out', { result: 'error', message: '2b3c4d5 could not be checked out in /var/lib/sleutel/update/src, so nothing was installed. The clone was removed; the next run makes it again and tries again.' }, {},
      `${H} The last update could not be made ready on the server (12 minutes ago), so nothing was installed; the next check tries again.`],
    ['off', { auto: false, when: 'off', result: 'off', message: 'Automatic updates are off (WHEN=off in /etc/sleutel/update.env).' }, {}, 'Off. Updates come when install.sh is run on the server.'],
  ];
  for (const [name, o, times, want] of cases) {
    files.update = await status(u, o, times); await refill(u);
    assert.deepEqual(await rows(u), [['Updates', want]], name);
  }
  // The page tells the kinds of a refusal and an error apart by the words sleutel-update writes (update.sh), as in
  // the messages above. Those words are still there.
  const updater = fs.readFileSync(path.join(ROOT, 'update.sh'), 'utf8');
  for (const words of ['was set back on GitHub to', 'the history on GitHub was rewritten', ') is not on $BRANCH of ', 'has no signature that git verify-commit accepts',
    'could not be reached, or has no branch', '"sleutel-update stopped before it was done', 'again failed too', 'Which version ran before was not known, so there is no version to put back', '"What install.sh said last:"',
    'was stopped twice before install.sh ended', 'could not be checked out in $SRC, so nothing was installed'])
    assert.ok(updater.includes(words), `update.sh no longer says: ${words}`);
  // Both rows, the version above.
  files.version = ver(); files.update = await status(u); await refill(u);
  assert.deepEqual((await rows(u)).map(r => r[0]), ['Version', 'Updates']);
  // install.sh was run by hand after the last check (as a refusal asks): what that check found is no longer so.
  const now = await u.sl(() => Date.now()), minutes = m => new Date(now - m * 60000).toISOString().replace(/\.\d+Z$/, 'Z');
  const refused = await status(u, { result: 'refused', latest: C2, message: 'The newest version on main (2b3c4d5) does not follow from the installed one (1a2b3c4): the history on GitHub was rewritten. Nothing was installed.' }, { checked: 30 });
  files.version = ver({ commit: C2, at: minutes(5) }); files.update = refused; await refill(u);
  assert.deepEqual((await rows(u))[1], ['Updates', `${H} Another version was installed on the server after the last check (5 minutes ago); the next check says whether there is a newer one.`]);
  // The same version installed again, or one installed before that check: the check still says what is so.
  for (const v of [ver({ commit: C1, at: minutes(5) }), ver({ commit: C1 + '+local', at: minutes(5) }), ver({ commit: C2, at: minutes(45) })]) {
    files.version = v; await refill(u);
    assert.deepEqual((await rows(u))[1], ['Updates', `${H} Not updated: GitHub's history no longer builds on this version. Run install.sh on the server to choose.`], JSON.stringify(v));
  }
  // What the server says is shown as text, never as HTML.
  files.update = await status(u, { result: 'refused', branch: '<img src=x onerror="window.__hit=1">', message: '<b>set back</b>' }); await refill(u);
  assert.equal(await u.page.locator('#setVersion img, #setVersion b').count(), 0);
  assert.equal(await u.page.evaluate(() => window.__hit), undefined);
  // A file that is not a status (an old one, half a file) shows nothing.
  for (const bad of [{}, { result: 'up-to-date' }, [], 'up to date']) {
    files.version = null; files.update = bad; await refill(u);
    assert.deepEqual(await rows(u), [], JSON.stringify(bad));
  }
  assert.deepEqual(real(u.errors), []);
});

test('an installed app shows This app for the version alone; without the files the section stays out, as it did', async () => {
  const u = await open(app, { viewport: COMPUTER }); extra.push(u);
  await u.page.addInitScript(() => { const mm = window.matchMedia.bind(window); window.matchMedia = q => (/display-mode:\s*standalone/.test(q) ? Object.assign(mm('(min-width:0px)'), { media: q }) : mm(q)); });
  await serveFiles(u.ctx); await versioned(u.ctx); await u.reload();
  files.version = ver(); files.update = await status(u);
  await openGeneral(u); await refill(u);
  const shown = await thisApp(u);
  assert.equal(shown[0], 'This app');
  assert.equal(shown.length, 3);
  assert.match(shown[1], /^Version 1a2b3c4, installed /);
  assert.match(shown[2], /^Updates Automatic, every hour, from GitHub\./);
  assert.equal(await u.page.locator('#installApp').count(), 0);
  files.version = null; files.update = null; await refill(u);
  assert.equal(await thisApp(u), null);
});

test('the notice: 60 s after the start, when the page is shown again and every half hour while it is shown, it asks the server; a newer page gets a notice that stays, is read out and takes no focus', async () => {
  files.version = ver(); files.update = null;
  const u = await tab({ clock: true }), page = u.page;
  await page.locator('#input').focus();
  const focus = (await notice(u)).focus;
  assert.equal(focus, 'input');
  await page.evaluate(() => { window.__same = 1; });
  // Not before a minute has passed.
  await page.clock.fastForward(50000); await sleep(300);
  assert.equal(u.asked.version, 0);
  await page.clock.fastForward(10000);
  await until('the server was asked', () => u.asked.version === 1);
  const shown = await until('the notice', async () => { const n = await notice(u); return n.words && n; });
  assert.deepEqual(shown, { words: 'Sleutel was updated on the server.', buttons: ['Reload', 'Close message'], focus: 'input' });
  // It is read out, from a status line that was there before the words came, and the update file was not asked for.
  assert.equal(await page.evaluate(() => document.querySelector('#verNote [role=status]').textContent.trim()), 'Sleutel was updated on the server.');
  assert.equal(u.asked.update, 0);
  // It stays, and never reloads by itself: not after an hour either. (A jump of the clock fires a timer once at most,
  // so the hour goes in two halves.) Every half hour while the page is shown: two checks in that hour.
  await page.clock.fastForward(30 * 60000); await until('the first check', () => u.asked.version === 2); await lookDone(u);
  await page.clock.fastForward(30 * 60000); await until('the second check', () => u.asked.version === 3); await lookDone(u);
  assert.equal((await notice(u)).words, 'Sleutel was updated on the server.');
  assert.equal(await page.evaluate(() => window.__same), 1);
  assert.equal(u.asked.version, 3);
  // Not while it is hidden.
  await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
  await page.clock.fastForward(30 * 60000); await sleep(300);
  assert.equal(u.asked.version, 3);
  // Shown again: asked at once.
  await page.evaluate(() => { delete document.visibilityState; });
  await lookAgain(u, 'asked when shown again');
  assert.equal(u.asked.version, 4);
  // Closed, it stays away for this version; the focus goes back to the message box.
  await page.getByRole('button', { name: 'Close message' }).click();
  assert.deepEqual(await notice(u), { words: null, buttons: [], focus: 'input' });
  await lookAgain(u); assert.equal(u.asked.version, 5); await sleep(300);
  assert.equal((await notice(u)).words, null);
  // A still newer version on the server: once more.
  files.version = ver({ app: 'aaaaaaaaaaaa' });
  await lookAgain(u, 'asked for the next version');
  await until('a notice for the next version', async () => (await notice(u)).words === 'Sleutel was updated on the server.');
  // Back to the version of this page (the update was taken back): the notice goes.
  files.version = ver({ app: V });
  await lookAgain(u, 'asked for the version of this page');
  await until('the notice goes', async () => (await notice(u)).words === null);
  assert.equal(await page.evaluate(() => window.__same), 1);
  // Reload, with no reply being written, loads the page anew.
  files.version = ver({ app: 'bbbbbbbbbbbb' });
  await lookAgain(u, 'asked for one more version');
  await until('the notice', async () => (await notice(u)).words !== null);
  const loaded = page.waitForEvent('load');
  await page.getByRole('button', { name: 'Reload', exact: true }).click();
  await loaded; await u.ready();
  assert.equal(await page.evaluate(() => window.__same), undefined);
  assert.deepEqual(real(u.errors), []);
});

test('no notice while the server has the page that is open', async () => {
  files.version = ver({ app: V });
  const u = await tab();
  await lookAgain(u, 'the server was asked');
  assert.equal(u.asked.version, 1);
  await sleep(400);
  assert.equal((await notice(u)).words, null);
  // Nor for what is not a version file.
  for (const bad of ['page', null, { app: 'not a version' }, { commit: C1 }]) {
    files.version = bad;
    await lookAgain(u, 'asked'); await sleep(300);
    assert.equal((await notice(u)).words, null, JSON.stringify(bad));
  }
});

test('under a dialog the notice waits until the dialog is closed, and does not come when the server has this page again by then', async () => {
  files.version = ver(); files.update = null;
  const u = await tab();
  // Settings, a modal dialog, makes the rest of the page inert: words that came there would not be read out.
  await openGeneral(u);
  await lookAgain(u, 'the server was asked');
  await sleep(400);
  assert.equal((await notice(u)).words, null, 'not while Settings is open');
  await closeSettings(u);
  await until('the notice, once Settings is closed', async () => (await notice(u)).words === 'Sleutel was updated on the server.');
  assert.deepEqual(real(u.errors), []);
  // A still newer version that the server takes back while Settings is open: nothing comes once it is closed.
  files.version = ver({ app: 'aaaaaaaaaaaa' });
  await openGeneral(u);
  await lookAgain(u, 'asked');
  files.version = ver({ app: V });
  await lookAgain(u, 'asked again');
  await closeSettings(u);
  await sleep(600);
  assert.equal((await notice(u)).words, null, 'the server has this page again');
  assert.deepEqual(real(u.errors), []);
});

test('the service worker leaves the two files to the server: a look is never answered from what it keeps', () => {
  // web/sw.js in a context of its own (as test/unit/sw-click.test.js runs it): a fetch it does not answer goes to the
  // server as the page asked it, with cache: 'no-store'.
  const SITE = 'https://sleutel.example', on = {};
  const self = { addEventListener: (type, fn) => { on[type] = fn; }, skipWaiting() {}, clients: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'web', 'sw.js'), 'utf8'), { self, location: new URL(SITE + '/sw.js'), URL, setTimeout, clearTimeout, Promise, console,
    caches: { open: async () => ({ match: async () => new Response('{"app":"000000000000"}') }) }, fetch: async () => { throw new Error('no network here'); } });
  for (const file of ['/version.json', '/update.json']) for (const mode of ['cors', 'same-origin']) {
    let answered = false;
    on.fetch({ request: { method: 'GET', url: SITE + file, mode, destination: '' }, respondWith: () => { answered = true; }, waitUntil() {} });
    assert.equal(answered, false, `${file} (${mode})`);
  }
});

test('Reload waits for the reply that is being written, says so, and then reloads with the reply kept', async () => {
  files.version = ver();
  const u = await tab(), page = u.page;
  const words = Array.from({ length: 80 }, (_, i) => 'word' + i).join(' ');
  await u.say('slow: ' + words);
  await page.waitForSelector('#send[aria-label="Stop reply"]');
  await shownAgain(u);
  await until('the notice', async () => (await notice(u)).words !== null);
  await page.evaluate(() => { window.__same = 1; });
  const loaded = page.waitForEvent('load', { timeout: 60000 });
  await page.getByRole('button', { name: 'Reload', exact: true }).click();
  const WAITS = 'Sleutel was updated on the server. It reloads once the reply that is being written is done.';
  assert.equal((await notice(u)).words, WAITS);
  assert.equal(await page.locator('#verNote .ver-reload').getAttribute('aria-disabled'), 'true');
  // A still newer page on the server meanwhile: the Reload goes on waiting, and then loads that one.
  files.version = ver({ app: 'cccccccccccc' });
  await lookAgain(u);
  await sleep(300);
  assert.equal((await notice(u)).words, WAITS);
  await sleep(600);
  assert.equal(await page.evaluate(() => window.__same), 1, 'not reloaded while the reply is written');
  assert.equal(await page.locator('#send[aria-label="Stop reply"]').count(), 1);
  await loaded; await u.ready();
  assert.equal(await page.evaluate(() => window.__same), undefined);
  const kept = await u.sl(w => window.__sl.chats.some(c => c.messages.some(m => m.role === 'assistant' && !m.stopped && JSON.stringify(m.content).includes(w))), 'word79');
  assert.equal(kept, true, 'the whole reply is kept');
  // Closed while it waits, it does not reload.
  await u.say('slow: ' + words);
  await page.waitForSelector('#send[aria-label="Stop reply"]');
  await shownAgain(u);
  await until('the notice', async () => (await notice(u)).words !== null);
  await page.evaluate(() => { window.__same = 2; });
  await page.getByRole('button', { name: 'Reload', exact: true }).click();
  await page.getByRole('button', { name: 'Close message' }).click();
  await u.reply(/word79/);
  await sleep(2500);
  assert.equal(await page.evaluate(() => window.__same), 2);
  assert.deepEqual(real(u.errors), []);
});

test('at phone width the notice and the rows fit on the screen, with buttons that a finger can hit', async () => {
  files.version = ver(); files.update = await status(ui, { result: 'refused', latest: C2, message: 'The newest version on main (2b3c4d5) does not follow from the installed one (1a2b3c4): the history on GitHub was rewritten.' });
  const u = await tab({ viewport: PHONE, context: { hasTouch: true, isMobile: true } }), page = u.page;
  await shownAgain(u);
  await until('the notice', async () => (await notice(u)).words !== null);
  const box = await page.evaluate(() => {
    const n = document.getElementById('verNote'), r = n.getBoundingClientRect();
    return { left: r.left, right: r.right, bottom: r.bottom, wide: document.documentElement.scrollWidth, buttons: [...n.querySelectorAll('button')].map(b => { const q = b.getBoundingClientRect(); return [q.left, q.right, q.width, q.height]; }) };
  });
  assert.ok(box.left >= 0 && box.right <= PHONE.width && box.bottom <= PHONE.height, JSON.stringify(box));
  assert.ok(box.wide <= PHONE.width, 'no sideways scroll: ' + box.wide);
  for (const [l, r, w, h] of box.buttons) assert.ok(l >= 0 && r <= PHONE.width && w >= 40 && h >= 40, JSON.stringify(box.buttons));
  await openGeneral(u); await refill(u);
  assert.deepEqual((await rows(u)).map(r => r[0]), ['Version', 'Updates']);
  const fit = await page.evaluate(() => [...document.querySelectorAll('#setVersion .set-row')].every(r => { const q = r.getBoundingClientRect(); return q.left >= 0 && q.right <= innerWidth; }));
  assert.equal(fit, true);
  assert.deepEqual(real(u.errors), []);
});

test('an answer that does not come is waited for 8 seconds at most: the looks after it ask again, and General does not wait for it', async () => {
  files.version = 'hang'; files.update = null;
  const u = await tab({ clock: true }), page = u.page;
  await shownAgain(u);
  await until('the server was asked', () => u.asked.version === 1);
  await shownAgain(u); await sleep(300);
  assert.equal(u.asked.version, 1, 'one look at a time');
  // The network answers again, but that first look still waits.
  files.version = ver();
  await page.clock.fastForward(8000); await sleep(300);
  await lookAgain(u); assert.equal(u.asked.version, 2);
  await until('the notice', async () => (await notice(u)).words === 'Sleutel was updated on the server.');
  // A door into General (here the first field there) lands while the update file hangs, once the wait is over.
  files.update = 'hang';
  // The version file does come: the clock moves on only once its answer is there, or its wait would end it too.
  const versionRead = page.waitForEvent('requestfinished', r => new URL(r.url()).pathname === '/version.json');
  const landed = page.evaluate(() => window.__sl.openSettingsAt('fMax').then(() => document.activeElement && document.activeElement.id));
  await until('the update file was asked for', () => u.asked.update === 1);
  await versionRead; await sleep(200);
  await page.clock.fastForward(8000);
  assert.equal(await Promise.race([landed, sleep(5000).then(() => 'still waiting')]), 'fMax');
  assert.deepEqual((await rows(u)).map(r => r[0]), ['Version'], 'what came is shown');
  assert.deepEqual(real(u.errors), []);
});

test('Reload waits for a message that is being typed, says so, and reloads once it is sent and answered', async () => {
  files.version = ver(); files.update = null;
  const u = await tab(), page = u.page;
  await shownAgain(u);
  await until('the notice', async () => (await notice(u)).words !== null);
  await page.locator('#input').fill('say: half a message that I am typing');
  await page.evaluate(() => { window.__same = 1; });
  await page.getByRole('button', { name: 'Reload', exact: true }).click();
  const TYPED = 'Sleutel was updated on the server. It reloads once the message you are typing is sent.';
  assert.equal((await notice(u)).words, TYPED);
  assert.equal(await page.locator('#verNote .ver-reload').getAttribute('aria-disabled'), 'true');
  await sleep(2500);
  assert.equal(await page.evaluate(() => window.__same), 1, 'not reloaded: the message would be lost');
  assert.equal(await page.locator('#input').inputValue(), 'say: half a message that I am typing');
  // Sent: the page waits for the reply, then reloads, with the message and its reply kept.
  const loaded = page.waitForEvent('load', { timeout: 60000 });
  await page.click('#send');
  await loaded; await u.ready();
  assert.equal(await page.evaluate(() => window.__same), undefined);
  const kept = await u.sl(() => window.__sl.chats.some(c => c.messages.some(m => m.role === 'user' && JSON.stringify(m.content).includes('half a message that I am typing'))
    && c.messages.some(m => m.role === 'assistant')));
  assert.equal(kept, true, 'the message and its reply are kept');
  assert.deepEqual(real(u.errors), []);
});

test('This app has a line between its rows, as the other sections do: under the install row too when the version rows follow it', async () => {
  const u = await tab();
  const lines = () => u.page.evaluate(() => [...document.getElementById('setInstall').closest('.set-section').querySelectorAll('.set-row')]
    .map(r => [r.querySelector('.set-row-name').textContent, getComputedStyle(r).borderBottomWidth]));
  files.version = ver(); files.update = await status(u);
  await openGeneral(u); await refill(u);
  assert.deepEqual(await lines(), [['Install as an app', '1px'], ['Version', '1px'], ['Updates', '0px']]);
  files.version = null; files.update = null; await refill(u);
  assert.deepEqual(await lines(), [['Install as an app', '0px']], 'the last row of the section has none');
});
