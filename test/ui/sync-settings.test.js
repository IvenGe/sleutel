'use strict';
// Two devices of one person change the settings or the projects: what either device changed is kept, a device that
// only fetched a new list of models changes nothing for the other, a form filled before a pull writes nothing old back,
// and a session of this page leaves the server no sign of an older page (SYNC-DESIGN 5.3, 5.10, 5.12). With a Sleutel of
// its own (see lib.js), of this checkout or of the one SYNC_REPO names:
//   SLEUTEL_RUNNER_URL=http://127.0.0.1:18790 SLEUTEL_RUNNER_TOKEN=test node --test test/ui/sync-settings.test.js
//
// Seen failing against OLD (SYNC_REPO=$S/sync-page-old, today's page and server, step E2):
//   'settings-last-writer-wins: A adds ...' failed with "A's key, skill and memory on B": B, which had changed the theme
//   while it was offline, sent its whole settings over A's (today's verdict 'keep'), on the server and then on A too.
//   'settings-last-writer-wins, the other way round ...' failed with "B's theme on A, B and the server": A, offline with
//   its additions, sent its whole settings over the theme B had sent meanwhile.
//   'B starts during A's change ...' failed with "the skill A added on B, A and the server": the list of models that B
//   fetched at its start counted as a change of B's settings (refreshModels saved them), so B's older settings went up
//   whole over A's.
//   'a reload of B while a model list changed ...' failed the same way, with "A's setting on A, B and the server" (the
//   page-load hole of notes-from-merges: today's unlock path waits for the pull, the page load does not).
//   'projects changed on both devices keep both changes' failed with "the server keeps both changes": B, with a project
//   added offline, sent its whole list over A's, which brought back the project A had deleted and A's old instructions.
//   'a model list without the chosen model ...' failed with "the choice on the server": the page that did not find the
//   chosen model in its list saved the first model of that list as the choice, and the other device took it.
// Guards (they pass against OLD as well, said so):
//   'a new device's first sync adds no copies ...' passes against OLD (today's 'mix' takes the account's settings). It
//   guards a step of E2: merged without a base, the prompts and agents a new device seeds with ids of its own would join
//   the account's as copies; it failed so on the branch until the first sync took the account's settings (keys kept).
//   'settings-form-overwrites-synced: ...' passes against OLD: since the settings were redesigned, a field saves only
//   what was typed into it (ui/settings-save.js bindField), so Done writes nothing that was not typed. It stays here as
//   the finding's guard.
// Cannot run against OLD (today's server keeps no oldSeen; serverCopy gives null there):
//   'a session of this page leaves oldSeen empty ...' was seen failing on the branch before E2 (at 0e49edc): the page's
//   own settings and projects still went up unlabelled, which the server counts as an older page.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { stack, open, done, sleep } = require('./lib');
const probe = require('./sync-probe');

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
const server = () => probe.settingsOnServer(app);
// What a device (or the server's data) holds of the settings these tests look at.
const seen = S => ({ key: (S.keys || {}).openai || null, skills: (S.skills || []).map(k => k.name).sort(),
  memory: ((S.memory || {}).items || []).map(x => x.text).sort(), theme: S.theme });
const settingsOf = u => u.sl(() => JSON.parse(JSON.stringify(window.__sl.S)));
// A change of the settings on device u, saved as a person's change is: fn(S, arg) runs in the page, then the save.
const change = (u, fn, arg) => u.sl(fn, arg).then(() => u.sl(() => window.__sl.saveSettings()));

test('settings-last-writer-wins: A adds a key, a skill and a memory; B, not synced, switches the theme: all of A\'s additions on both, and one theme everywhere', async () => {
  await rounds(A, B);
  const was = (await settingsOf(B)).theme, other = was === 'light' ? 'dark' : 'light';
  await offline(B);
  try {
    // The phone (B) has no connection for a while; its owner picks another theme there.
    await change(B, a => { window.__sl.S.theme = a; }, other);
    // Meanwhile on the laptop (A): a key, a skill, something to remember.
    await change(A, () => { const S = window.__sl.S; S.keys.openai = 'sk-test-a-openai'; S.skills.push({ id: 'skill-from-a', name: 'Skill from A', on: true, instructions: 'Do it my way.' });
      S.memory.items.push({ id: 'mem-from-a', text: 'Prefers metric units', at: Date.now() }); });
    await until('A\'s additions on the server', async () => { await round(A); const s = await server(); return s && seen(s).skills.includes('Skill from A'); });
  } finally { await online(B); }
  await rounds(B, A);
  const want = { key: 'sk-test-a-openai', skill: true, memory: true };
  const of = S => ({ key: seen(S).key, skill: seen(S).skills.includes('Skill from A'), memory: seen(S).memory.includes('Prefers metric units') });
  assert.deepEqual({ a: of(await settingsOf(A)), b: of(await settingsOf(B)), server: of(await server()) }, { a: want, b: want, server: want },
    'A\'s key, skill and memory on B, on A and on the server');
  // A switch has no base to compare with in Release 1: the server's value stands (a stated limit, 11.2 item 6), but the
  // devices and the server agree on it.
  const themes = [(await settingsOf(A)).theme, (await settingsOf(B)).theme, (await server()).theme];
  assert.equal(new Set(themes).size, 1, 'one theme everywhere: ' + themes.join(', '));
});

test('settings-last-writer-wins, the other way round: B\'s theme reaches the server first; A, not synced, adds a key, a skill and a memory: all of it on both', async () => {
  await rounds(A, B);
  const was = (await settingsOf(B)).theme, other = was === 'light' ? 'dark' : 'light';
  await offline(A);
  try {
    await change(A, () => { const S = window.__sl.S; S.keys.deepseek = 'sk-test-a-deepseek'; S.skills.push({ id: 'skill-second-a', name: 'Second skill from A', on: true, instructions: 'Again my way.' });
      S.memory.items.push({ id: 'mem-second-a', text: 'Likes trains', at: Date.now() }); });
    await change(B, a => { window.__sl.S.theme = a; }, other);
    await until('B\'s theme on the server', async () => { await round(B); const s = await server(); return s && s.theme === other; });
  } finally { await online(A); }
  await rounds(A, B);
  const want = { key: 'sk-test-a-deepseek', skill: true, memory: true, theme: other };
  const of = S => ({ key: (S.keys || {}).deepseek || null, skill: seen(S).skills.includes('Second skill from A'), memory: seen(S).memory.includes('Likes trains'), theme: S.theme });
  assert.deepEqual({ a: of(await settingsOf(A)), b: of(await settingsOf(B)), server: of(await server()) }, { a: want, b: want, server: want },
    'A\'s additions and B\'s theme on A, B and the server');
});

// B fetches a list of Gemini models that differs from the one it had, while its pull waits: the list may not count as a
// change of the settings. start(): how B starts (a reload, or opening the page again); its pull waits for the list.
async function withModelsChanging(u, start) {
  const MODELS = /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/openai\/models/, SYNCED = /\/api\/sync\?/;
  let asked = 0, release; const gate = new Promise(r => { release = r; });
  await u.page.route(MODELS, r => { asked++; return r.fulfill({ json: { object: 'list', data: [{ id: 'gemini-3.8-flash' }, { id: 'gemini-9-sync-settings-' + Date.now() }] } }); });
  await u.page.route(SYNCED, async r => { await gate; await r.fallback(); });
  try {
    const going = start();
    await until('the list of models asked for', async () => asked > 0, 20000);
    await sleep(1500);                      // the list is in and saved before the pull takes the news
    release();
    await going;
  } finally { release(); await u.page.unroute(SYNCED); await u.page.unroute(MODELS); }
  return asked;
}

test('B starts during A\'s change: the list of models B fetched at its start does not undo the skill A added', async () => {
  await change(A, () => { window.__sl.S.keys.gemini = 'AIza-test-sync-settings'; });
  await rounds(A, B);
  assert.equal((await settingsOf(B)).keys.gemini, 'AIza-test-sync-settings', 'B has the key');
  // B is closed while A adds a skill.
  await B.page.goto('about:blank');
  await change(A, () => { window.__sl.S.skills.push({ id: 'skill-b-closed', name: 'Skill while B was closed', on: true, instructions: 'Short answers.' }); });
  await until('the skill on the server', async () => { await round(A); const s = await server(); return s && seen(s).skills.includes('Skill while B was closed'); });
  // B opens again; its list of Gemini models has a new model by now.
  await withModelsChanging(B, async () => { await B.page.goto(app.url); await B.ready(); });
  await rounds(B, A);
  const has = S => seen(S).skills.includes('Skill while B was closed');
  assert.deepEqual({ b: has(await settingsOf(B)), a: has(await settingsOf(A)), server: has(await server()) }, { b: true, a: true, server: true },
    'the skill A added on B, A and the server');
});

test('a reload of B while a model list changed keeps a setting A changed meanwhile', async () => {
  await rounds(A, B);
  // B says it is in the background, so that it pulls only when this test says so, until it is reloaded.
  await B.page.evaluate(() => Object.defineProperty(document, 'visibilityState', { get: () => 'hidden', configurable: true }));
  const hint = await A.sl(() => { const sl = window.__sl; sl.S.fileHint = !sl.S.fileHint; sl.saveSettings(); return sl.S.fileHint; });
  await until('A\'s setting on the server', async () => { await round(A); const s = await server(); return s && s.fileHint === hint; });
  await withModelsChanging(B, () => B.reload());
  await rounds(B, A);
  const models = await B.sl(() => (window.__sl.S.models.gemini || []).map(m => m.id));
  assert.ok(models.some(id => id.startsWith('gemini-9-sync-settings-')), 'B has the new list: ' + models.join(', '));
  assert.deepEqual({ b: (await settingsOf(B)).fileHint, a: (await settingsOf(A)).fileHint, server: (await server()).fileHint }, { b: hint, a: hint, server: hint },
    'A\'s setting on A, B and the server');
});

test('a model list without the chosen model changes the choice neither on the server nor on the other device', async () => {
  // A chooses a model of OpenAI that the list of B will not have.
  await A.use('openai', 'gpt-6-luna');
  await until('the choice on the server', async () => { await round(A); const s = await server(); return s && s.provider === 'openai' && s.model === 'gpt-6-luna'; });
  await rounds(B);
  const OPENAI = /^https:\/\/api\.openai\.com\/v1\/models/;
  await B.page.route(OPENAI, r => r.fulfill({ json: { object: 'list', data: [{ id: 'gpt-6-terra' }, { id: 'gpt-6-sol' }] } }));
  try {
    await B.sl(() => window.__sl.refreshModels());
    await rounds(B, A);
    const s = await server(), a = await settingsOf(A);
    assert.deepEqual({ server: [s.provider, s.model], a: [a.provider, a.model] }, { server: ['openai', 'gpt-6-luna'], a: ['openai', 'gpt-6-luna'] },
      'the choice on the server and on A');
    // B uses a model of its list for now, as before, and says nothing of it to the other devices.
    const b = await settingsOf(B);
    assert.equal(b.provider, 'openai');
    assert.ok(['gpt-6-terra', 'gpt-6-sol'].includes(b.model), 'B uses a model of its own list for now: ' + b.model);
  } finally {
    await B.page.unroute(OPENAI);
    await B.sl(() => window.__sl.refreshModels());
  }
  await A.use('anthropic', 'claude-haiku-5-5');
  await rounds(A, B);
});

test('projects changed on both devices keep both changes', async () => {
  await A.sl(() => { window.__sl.projects.push({ id: 'projexam01', name: 'Exam', instructions: 'Old instructions' }, { id: 'projtrip01', name: 'Trip', instructions: 'x' }); window.__sl.saveProjects(); });
  await until('both projects on B', async () => { await rounds(A, B); return B.sl(() => window.__sl.projects.filter(p => /^proj(exam|trip)01$/.test(p.id)).length === 2); });
  await offline(B);
  try {
    await B.sl(() => { window.__sl.projects.push({ id: 'projnewb01', name: 'New on B', instructions: 'y' }); window.__sl.saveProjects(); });
    await A.sl(() => { const p = window.__sl.projects; p.find(x => x.id === 'projexam01').instructions = 'NEW INSTRUCTIONS FROM A'; p.splice(p.findIndex(x => x.id === 'projtrip01'), 1); window.__sl.saveProjects(); });
    await until('A\'s projects on the server', async () => { await round(A); const c = await probe.serverCopy(app), list = c.projects ? c.projects.data : [];
      return Array.isArray(list) && !list.some(p => p.id === 'projtrip01'); });
  } finally { await online(B); }
  await rounds(B, A);
  const show = list => (Array.isArray(list) ? list : []).filter(p => /^proj(exam|trip|newb)01$/.test(p.id)).map(p => p.name + ': ' + p.instructions).sort().join(' | ');
  const want = 'Exam: NEW INSTRUCTIONS FROM A | New on B: y';
  const c = await probe.serverCopy(app);
  assert.deepEqual({ server: show(c.projects && c.projects.data), a: show(await A.sl(() => window.__sl.projects)), b: show(await B.sl(() => window.__sl.projects)) },
    { server: want, a: want, b: want }, 'the server keeps both changes, and so do both devices');
});

test('a new device\'s first sync adds no copies of the prompts and agents it starts with to the account', async () => {
  await rounds(A, B);
  const ids = s => ({ prompts: (s.prompts || []).map(x => x.id).sort(), agents: ((s.council || {}).agents || []).map(x => x.id).sort() });
  const before = ids(await server());
  assert.ok(before.prompts.length > 0, 'the account has the prompts a device starts with');
  // A third device: its own settings were seeded with ids of their own (features/prompts.js).
  const C = await open(app);
  try {
    await rounds(C, A);
    assert.deepEqual(ids(await server()), before, 'the account\'s prompts and agents, no more');
    assert.deepEqual(ids(await settingsOf(C)), before, 'and those are the ones the new device has');
  } finally { await C.close(); }
});

test('settings-form-overwrites-synced: B saves instructions, name and a key; A opens Settings early and presses Done: kept on the server and on B', async () => {
  await rounds(A, B);
  // B: Settings › Personalization, the instructions and a name typed; an OpenAI key saved on Models & keys.
  await B.sl(() => window.__sl.openSettingsTab('personal'));
  await B.page.fill('#fSystem', 'Answer in Dutch.'); await B.page.fill('#fName', 'Bea');
  await B.page.locator('#fName').blur();
  await B.sl(() => window.__sl.openSettingsTab('models'));
  await B.page.fill('#key-openai', 'sk-from-device-b'); await B.page.click('#setSaveKey');
  await until('B\'s key saved', () => B.sl(() => window.__sl.S.keys.openai === 'sk-from-device-b'));
  await B.page.click('#setSave');
  await until('B\'s settings on the server', async () => { await round(B); const s = await server(); return s && s.system === 'Answer in Dutch.' && s.name === 'Bea' && (s.keys || {}).openai === 'sk-from-device-b'; });
  // A opens Settings before its pull has taken B's settings: the form is filled with the old values. It looks at
  // Appearance and presses Done, without typing anything.
  const SYNCED = /\/api\/sync\?/;
  let release; const gate = new Promise(r => { release = r; });
  await A.page.route(SYNCED, async r => { await gate; await r.fallback(); });
  try {
    const pulling = A.sl(() => window.__sl.sync.pull());
    await A.sl(() => window.__sl.openSettingsTab('personal'));
    assert.notEqual(await A.page.inputValue('#fSystem'), 'Answer in Dutch.', 'the form was filled before the pull');
    await A.sl(() => window.__sl.openSettingsTab('look'));
    release(); await pulling;
    await A.page.click('#setSave');
  } finally { release(); await A.page.unroute(SYNCED); }
  await rounds(A, B);
  const of = S => ({ system: S.system, name: S.name, key: (S.keys || {}).openai });
  const want = { system: 'Answer in Dutch.', name: 'Bea', key: 'sk-from-device-b' };
  assert.deepEqual({ server: of(await server()), b: of(await settingsOf(B)), a: of(await settingsOf(A)) }, { server: want, b: want, a: want });
});

test('a session of this page leaves oldSeen empty: settings, projects, a file of a project and the tasks page', async () => {
  await change(A, a => { window.__sl.S.name = a; }, 'Ada');
  await A.sl(() => { window.__sl.projects.push({ id: 'projoldseen', name: 'Old seen', instructions: '' }); window.__sl.saveProjects(); });
  await A.sl(async () => { const sl = window.__sl; await sl.kbAdd(sl.projects.find(p => p.id === 'projoldseen'), [new File(['notes of the garden'], 'notes.txt', { type: 'text/plain' })]); });
  await A.sl(() => window.__sl.openTasks());
  await sleep(1500);
  await A.page.evaluate(() => document.getElementById('settings').close());
  await rounds(A, B);
  const copy = await probe.serverCopy(app);
  assert.ok(copy.boot !== null, 'a server of Release 1 (today\'s keeps no oldSeen)');
  assert.ok(!copy.oldSeen, 'no request of this page counted as an older page\'s: oldSeen ' + copy.oldSeen);
  assert.ok(Array.isArray(copy.projects && copy.projects.data) && copy.projects.data.some(p => p.id === 'projoldseen'), 'the project is on the server');
  assert.equal(copy.settings.data.name, 'Ada');
});

// Repair, no-function-lost lens (probe rounds2 S13). Seen failing on the branch before the repair: every settings merge ran
// without a base, so a name the person had just typed here, while another device changed only the theme, counted as
// changed on both: the other device's (older) value stood, the field went back to it, and the new name went to Kept aside
// as 'no-base' ({field: '', S.name: '', asides: [['name', 'Grace Hopper', 'no-base']]}). A live tab now keeps the settings
// it last synced as the base of the merge: what only one side changed is that side's, without an aside.
test('a name typed here while another device changed only the theme stays, goes to the server, and nothing is kept aside', async () => {
  const phone = probe.asDevice(app, 'phone');
  await rounds(A, B);
  await A.sl(() => window.__sl.openSettingsTab('personal'));
  await A.page.waitForSelector('#fName');
  await phone.editSettings(d => { d.theme = d.theme === 'light' ? 'dark' : 'light'; });
  await A.page.click('#fName'); await A.page.fill('#fName', ''); await A.page.keyboard.type('Grace Hopper');
  await A.page.click('#fSystem'); await sleep(300);
  assert.equal(await A.sl(() => window.__sl.S.name), 'Grace Hopper', 'saved here when the field was left');
  for (let i = 0; i < 3; i++) { await round(A); await sleep(300); }
  const st = await A.page.evaluate(() => ({ field: document.getElementById('fName').value, name: window.__sl.S.name, asides: (window.__sl.S.asides || []).filter(a => a.path === 'name').map(a => a.value) }));
  assert.deepEqual(st, { field: 'Grace Hopper', name: 'Grace Hopper', asides: [] });
  assert.equal((await probe.settingsOnServer(app)).name, 'Grace Hopper', 'and it is on the server');
  await A.page.evaluate(() => { const d = document.getElementById('settings'); if (d.open) d.close(); });
});
