'use strict';
// The settings and the projects of two devices as one, path by path, and the model choice (web/app/core/sync-rules.js:
// merge3, SETTINGS_SCHEMA, PROJECTS_SCHEMA, formChanges, chooseModel; SYNC-DESIGN 5.3, 5.10 and 9.1), checked without
// a browser.
//   node --test test/unit/sync-merge3.test.js
// mine is the copy on this device, theirs the one from the server (or a proposal of an old page), base what both grew
// from or UNKNOWN. Two devices that changed different settings keep both changes; a text both changed keeps theirs and
// puts mine aside; a key or a list item removed on one side does not come back, and an edit is never lost to a removal;
// what a device fetches or decides for itself (its model lists, the sidebar, the automatic model) is never taken from
// another device; the lock is never moved by a merge. These are the rules behind the findings settings-last-writer-wins,
// settings-form-overwrites-synced and lock-resets-model (fix/SYNC.md), which the engine and the lock wire later.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const APP = path.join(__dirname, '..', '..', 'web', 'app'), FILE = path.join(APP, 'core', 'sync-rules.js');
const rules = () => import(pathToFileURL(FILE).href);
const is = assert.strictEqual, same = assert.deepStrictEqual;

// Everything a rule is given here is frozen, all the way down: a rule that changes what it is given throws.
const frozen = v => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(frozen); } return v; };
const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const S = (r, schema) => schema === 'projects' ? r.PROJECTS_SCHEMA : r.SETTINGS_SCHEMA;
// merge3 with frozen copies of what it is given, the settings schema unless named, and ctx {now, dev}.
const CTX = Object.freeze({ now: 1000, dev: 'phone' });
const m3 = (r, b, m, t, schema, p) => r.merge3(b === r.UNKNOWN ? b : frozen(copy(b)), frozen(copy(m)), frozen(copy(t)), S(r, schema), p, CTX);
const skill = (id, name, instructions, on = false) => ({ id, name, on, instructions });

/* ================= merge3: the rules of 5.3, in order ================= */

test('merge3 rule 1: a device key is mine; it is never taken from theirs', async () => {
  const r = await rules();
  const mine = { theme: 'dark', sideClosed: true, models: { openai: [{ id: 'gpt-6-luna' }] }, effortOk: { 'openai:gpt-6': 1 }, imageModels: ['a'], _auto: { provider: 'openai', model: 'x' } };
  const theirs = { theme: 'light', sideClosed: false, models: { openai: [{ id: 'gpt-5' }] }, effortOk: {}, imageModels: ['b'], _auto: { provider: 'deepseek', model: 'y' } };
  const out = m3(r, r.UNKNOWN, mine, theirs);
  same(out.value, { theme: 'light', sideClosed: true, models: mine.models, effortOk: mine.effortOk, imageModels: ['a'], _auto: mine._auto });
  same(out.asides, []);
  // A device key this device does not have is not taken from theirs either: of theirs' models nothing is left.
  same(m3(r, r.UNKNOWN, { theme: 'dark' }, theirs).value, { theme: 'light', models: {} });
  // The models a person took from OpenRouter's catalog are a pick, and sync (theirs stands, as for any value).
  same(m3(r, r.UNKNOWN, { models: { openrouter: [{ id: 'a' }], openai: [{ id: 'x' }] } }, { models: { openrouter: [{ id: 'b' }], openai: [{ id: 'y' }] } }).value,
    { models: { openrouter: [{ id: 'b' }], openai: [{ id: 'x' }] } });
});

test('merge3 rule 2: the lock is theirs; a merge never moves it', async () => {
  const r = await rules();
  const L1 = { salt: 's1', check: 'c1' }, L2 = { salt: 's2', check: 'c2' };
  same(m3(r, r.UNKNOWN, { lock: L1, theme: 'a' }, { lock: L2, theme: 'a' }).value, { lock: L2, theme: 'a' });
  same(m3(r, r.UNKNOWN, { lock: L1, theme: 'a' }, { theme: 'a' }).value, { theme: 'a' }, 'theirs without a lock: none');
  same(m3(r, r.UNKNOWN, { theme: 'a' }, { lock: L2, theme: 'a' }).value, { lock: L2, theme: 'a' }, 'mine without a lock: theirs');
  // The sealed vault that travels with the settings goes the same way: it is opened and merged elsewhere, never here.
  same(m3(r, r.UNKNOWN, { vault: 'mine-sealed' }, { vault: 'theirs-sealed' }).value, { vault: 'theirs-sealed' });
});

test('merge3 rule 3: with a base, mine unchanged gives theirs', async () => {
  const r = await rules();
  const base = { theme: 'dark', effort: 'low', system: 'Short answers.' };
  same(m3(r, base, base, { theme: 'light', effort: 'high', system: 'Answer in Dutch.' }).value, { theme: 'light', effort: 'high', system: 'Answer in Dutch.' });
  same(m3(r, base, base, { theme: 'light', effort: 'high', system: 'Answer in Dutch.' }).asides, [], 'nothing of mine to keep aside');
});

test('merge3 rule 4: with a base, theirs unchanged gives mine', async () => {
  const r = await rules();
  const base = { theme: 'dark', effort: 'low', system: 'Short answers.' };
  same(m3(r, base, { theme: 'dark', effort: 'high', system: 'Long answers.' }, base).value, { theme: 'dark', effort: 'high', system: 'Long answers.' });
  // A key mine removed goes, because theirs did not change it.
  same(m3(r, { theme: 'dark', name: 'Ann' }, { theme: 'dark' }, { theme: 'dark', name: 'Ann' }).value, { theme: 'dark' });
});

test('merge3 rule 6: equal copies give theirs, without asides or notes', async () => {
  const r = await rules();
  const v = { theme: 'dark', system: 'x', skills: [skill('a', 'A', 'do a')], keys: { openai: 'sk-1' } };
  const out = m3(r, r.UNKNOWN, v, v);
  same(out.value, v); same(out.asides, []); same(out.notes, []);
});

test('merge3 rule 7: one side without the value: a change beats a removal, and without a base the side that has it stays', async () => {
  const r = await rules();
  // With a base: mine removed the name, theirs changed it: theirs' change stays.
  same(m3(r, { name: 'Ann' }, {}, { name: 'Anna' }).value, { name: 'Anna' });
  // ... the other way round as well, and for a whole object.
  same(m3(r, { voice: { lang: 'nl' } }, { voice: { lang: 'en' } }, {}).value, { voice: { lang: 'en' } });
  // Without a base the side that has it, whichever it is.
  same(m3(r, r.UNKNOWN, {}, { system: 'Answer in Dutch.' }).value, { system: 'Answer in Dutch.' });
  same(m3(r, r.UNKNOWN, { system: 'Answer in Dutch.' }, {}).value, { system: 'Answer in Dutch.' });
});

test('merge3 rule 8: objects key by key: two devices that changed different keys keep both (settings-last-writer-wins)', async () => {
  const r = await rules();
  // The finding: the laptop added a key and a skill, the phone only changed the effort. Both stay.
  const base = { effort: 'medium', keys: { anthropic: 'ak' }, skills: [skill('plain', 'Plain language', 'Explain plainly.')] };
  const laptop = { effort: 'medium', keys: { anthropic: 'ak', openai: 'sk-new' }, skills: [...base.skills, skill('s2', 'My new skill', 'Do it well.')] };
  const phone = { effort: 'high', keys: { anthropic: 'ak' }, skills: base.skills };
  for (const b of [base, r.UNKNOWN]) {
    const out = m3(r, b, phone, laptop);
    same(out.value, { effort: b === base ? 'high' : 'medium', keys: { anthropic: 'ak', openai: 'sk-new' }, skills: laptop.skills }, b === base ? 'with a base' : 'without a base');
  }
  // Without a base the phone's effort and the laptop's differ: theirs stands, mine is only noted (rule 11).
  same(m3(r, r.UNKNOWN, phone, laptop).notes, [{ code: 'kept-theirs', path: 'effort' }]);
});

test('merge3 rule 10: a set: with a base what one side removed goes, without one the union', async () => {
  const r = await rules();
  const base = { compare: { on: true, models: ['a', 'b'] } };
  same(m3(r, base, { compare: { on: true, models: ['a', 'b', 'c'] } }, { compare: { on: true, models: ['b'] } }).value, { compare: { on: true, models: ['b', 'c'] } });
  same(m3(r, r.UNKNOWN, { compare: { on: true, models: ['a', 'c'] } }, { compare: { on: true, models: ['b'] } }).value, { compare: { on: true, models: ['b', 'a', 'c'] } });
  same(m3(r, r.UNKNOWN, { allowed: ['x'] }, { allowed: ['y'] }).value, { allowed: ['y', 'x'] }, 'the models Save tokens may use');
  same(m3(r, r.UNKNOWN, { mask: { words: ['Els'] } }, { mask: { words: ['Jan'] } }).value, { mask: { words: ['Jan', 'Els'] } }, 'the words to always hide');
});

test('merge3 rule 11: a value (a switch or a pick) gives theirs, and mine is noted, not kept aside', async () => {
  const r = await rules();
  const out = m3(r, { effort: 'medium', webSearch: false }, { effort: 'low', webSearch: true }, { effort: 'high', webSearch: false });
  same(out.value, { effort: 'high', webSearch: true }, 'webSearch: only mine changed it');
  same(out.asides, []);
  same(out.notes, [{ code: 'kept-theirs', path: 'effort' }]);
  same(m3(r, r.UNKNOWN, { sandbox: { on: true } }, { sandbox: { on: false } }).notes, [{ code: 'kept-theirs', path: 'sandbox.on' }]);
});

test('merge3 rule 12: a text both changed gives theirs and puts mine aside with its path', async () => {
  const r = await rules();
  const out = m3(r, { system: 'Short.' }, { system: 'Answer in English.' }, { system: 'Answer in Dutch.' });
  same(out.value.system, 'Answer in Dutch.');
  same(out.asides, [{ id: r.sigOf(['system', 'Answer in English.']), at: 1000, dev: 'phone', path: 'system', value: 'Answer in English.', why: 'both-changed' }]);
  same(out.value.asides, out.asides, 'the asides are kept in the settings, S.asides');
  // Without a base it cannot be known who changed it.
  const keys = m3(r, r.UNKNOWN, { keys: { openai: 'sk-mine' } }, { keys: { openai: 'sk-theirs' } });
  same(keys.value.keys, { openai: 'sk-theirs' });
  same(keys.asides.map(a => [a.path, a.value, a.why]), [['keys.openai', 'sk-mine', 'no-base']]);
  // A text in a list item, and a string under a key no schema lists, are texts as well.
  const sk = m3(r, { skills: [skill('a', 'A', 'one')] }, { skills: [skill('a', 'A', 'two')] }, { skills: [skill('a', 'A', 'three')] });
  same(sk.value.skills, [skill('a', 'A', 'three')]);
  same(sk.asides.map(a => [a.path, a.value]), [['skills#a.instructions', 'two']]);
  same(m3(r, r.UNKNOWN, { somethingNew: 'mine' }, { somethingNew: 'theirs' }).asides.map(a => [a.path, a.value]), [['somethingNew', 'mine']]);
  // An empty text is nothing a person wrote: it is not kept aside (a form that was never filled in).
  same(m3(r, r.UNKNOWN, { system: '' }, { system: 'Answer in Dutch.' }).asides, []);
});

/* ================= merge3: counters ================= */

const day = (n, inT, outT) => ({ spend: { days: { '2026-12-24': { 'openai:gpt-5.6-luna': { in: inT, out: outT, n } } } } });
const cell = v => v.spend.days['2026-12-24']['openai:gpt-5.6-luna'];

test('counters: two devices that add 3 each give +6', async () => {
  const r = await rules();
  const out = m3(r, day(1, 100, 10), day(4, 103, 12), day(4, 103, 50));
  same(cell(out.value), { in: 106, out: 52, n: 7 });
  same(out.asides, []); same(out.notes, []);
});

test('counters: equal numbers still add (each device counted its own)', async () => {
  const r = await rules();
  same(m3(r, { saved: { local: 2, frontier: 1 } }, { saved: { local: 5, frontier: 1 } }, { saved: { local: 5, frontier: 4 } }).value, { saved: { local: 8, frontier: 4 } });
});

test('counters: an absent value counts as 0 on every side', async () => {
  const r = await rules();
  same(m3(r, { saved: { local: 1 } }, { saved: { local: 1, trimmed: 30 } }, { saved: { local: 1, trimmed: 20 } }).value, { saved: { local: 1, trimmed: 50 } }, 'absent in the base');
  same(m3(r, { saved: { local: 5 } }, { saved: {} }, { saved: { local: 9 } }).value, { saved: { local: 4 } }, 'absent here (the base is 5, mine 0, theirs 9)');
});

test('counters: never below 0', async () => {
  const r = await rules();
  // Costs › Reset here (mine 0) while the other device counted 3 more: 3 + (0 - 10) is below 0.
  same(cell(m3(r, day(10, 1000, 100), day(0, 0, 0), day(13, 1300, 130)).value), { in: 300, out: 30, n: 3 });
  same(m3(r, { saved: { local: 10 } }, { saved: { local: 0 } }, { saved: { local: 3 } }).value, { saved: { local: 0 } });
});

test('counters: without a base the larger number, never a sum (the answer to an upload was lost)', async () => {
  const r = await rules();
  same(cell(m3(r, r.UNKNOWN, day(3, 30, 3), day(5, 20, 3)).value), { in: 30, out: 3, n: 5 });
  same(cell(m3(r, r.UNKNOWN, day(3, 30, 3), day(3, 30, 3)).value), { in: 30, out: 3, n: 3 }, 'the same counts on both sides stay as they are');
  same(m3(r, r.UNKNOWN, { saved: { local: 2 } }, { saved: {} }).value, { saved: { local: 2 } });
});

test('counters: rule 6 never applies above a counter', async () => {
  const r = await rules();
  // Both devices counted the same since the base, so the two copies are equal all the way down; still each counted.
  const out = m3(r, day(1, 10, 20), day(2, 15, 30), day(2, 15, 30));
  same(cell(out.value), { in: 20, out: 40, n: 3 });
  // Above a value, equal copies are simply theirs.
  same(m3(r, { theme: 'a' }, { theme: 'b' }, { theme: 'b' }).value, { theme: 'b' });
});

/* ================= merge3: lists by id ================= */

test('lists: added on both sides: theirs in their order, then mine\'s new ones', async () => {
  const r = await rules();
  const a = skill('a', 'A', 'x'), b = skill('b', 'B', 'y'), c = skill('c', 'C', 'z');
  same(m3(r, { skills: [a] }, { skills: [a, b] }, { skills: [a, c] }).value.skills, [a, c, b]);
  same(m3(r, r.UNKNOWN, { skills: [b, a] }, { skills: [a, c] }).value.skills, [a, c, b]);
});

test('lists: removed on one side, with a base, goes', async () => {
  const r = await rules();
  const a = skill('a', 'A', 'x'), b = skill('b', 'B', 'y');
  same(m3(r, { skills: [a, b] }, { skills: [a] }, { skills: [a, b] }).value.skills, [a]);
  same(m3(r, { skills: [a, b] }, { skills: [a, b] }, { skills: [b] }).value.skills, [b]);
  // A memory item and an agent of the council the same way.
  const m1 = { id: 'm1', text: 'I live in Utrecht.', at: 1 }, m2 = { id: 'm2', text: 'I have a cat.', at: 2 };
  same(m3(r, { memory: { on: true, items: [m1, m2] } }, { memory: { on: true, items: [m2] } }, { memory: { on: true, items: [m1, m2] } }).value.memory.items, [m2]);
});

test('lists: each item is merged with its base item, field by field', async () => {
  const r = await rules();
  const base = skill('a', 'A', 'Explain plainly.', false);
  const out = m3(r, { skills: [base] }, { skills: [{ ...base, on: true }] }, { skills: [{ ...base, instructions: 'Explain very plainly.' }] });
  same(out.value.skills, [{ id: 'a', name: 'A', on: true, instructions: 'Explain very plainly.' }]);
  same(out.asides, []);
});

test('lists: removed against changed, with a base: the change is kept and its id leaves _gone', async () => {
  const r = await rules();
  const a = skill('a', 'A', 'x'), b = skill('b', 'B', 'old');
  const out = m3(r, { skills: [a, b] }, { skills: [a], _gone: { skills: ['b'] } }, { skills: [a, { ...b, instructions: 'new' }] });
  same(out.value.skills, [a, { ...b, instructions: 'new' }]);
  same(out.value._gone, { }, 'b is no longer removed');
  same(out.asides, []);
  // Removed here and unchanged there: it goes, and the removal stays known.
  const gone = m3(r, { skills: [a, b] }, { skills: [a], _gone: { skills: ['b'] } }, { skills: [a, b] });
  same(gone.value.skills, [a]); same(gone.value._gone, { skills: ['b'] });
});

test('lists: removed against changed, without a base: removed, and the value kept aside (removed-elsewhere)', async () => {
  const r = await rules();
  const a = skill('a', 'A', 'x'), b = skill('b', 'B', 'new');
  // The server's copy removed b; an old page's proposal (mine) still has it, maybe changed. It does not come back, and
  // what it held is kept aside.
  const out = m3(r, r.UNKNOWN, { skills: [a, b] }, { skills: [a], _gone: { skills: ['b'] } });
  same(out.value.skills, [a]);
  same(out.value._gone, { skills: ['b'] });
  same(out.asides, [{ id: r.sigOf(['skills#b', b]), at: 1000, dev: 'phone', path: 'skills#b', value: b, why: 'removed-elsewhere' }]);
  // The other way round: removed here, still there.
  const back = m3(r, r.UNKNOWN, { skills: [a], _gone: { skills: ['b'] } }, { skills: [a, b] });
  same(back.value.skills, [a]); same(back.asides.map(x => [x.path, x.why]), [['skills#b', 'removed-elsewhere']]);
  // Without a _gone a removal without a base cannot be known: the item stays (as today).
  same(m3(r, r.UNKNOWN, { skills: [a] }, { skills: [a, b] }).value.skills, [a, b]);
});

test('lists: _gone is a union per list, capped at 1000 per list, the oldest removals dropped first', async () => {
  const r = await rules();
  same(m3(r, r.UNKNOWN, { _gone: { skills: ['x', 'y'], prompts: ['p'] } }, { _gone: { skills: ['y', 'z'], 'memory.items': ['m'] } }).value._gone,
    { skills: ['y', 'z', 'x'], 'memory.items': ['m'], prompts: ['p'] });
  // Each device adds a removal at the end of its list. 700 here and 700 there, 400 of them the same: the 1000 of the
  // union all stay. 800 and 1000 with 600 the same: 1200, and what goes are the oldest 200.
  const ids = (from, to) => Array.from({ length: to - from }, (_, i) => 'g' + String(from + i).padStart(4, '0'));
  const out = m3(r, r.UNKNOWN, { _gone: { skills: ids(0, 700) } }, { _gone: { skills: ids(300, 1000) } }).value._gone.skills;
  is(out.length, 1000, 'the union of 0..699 and 300..999 is 1000 ids, all kept');
  const more = m3(r, r.UNKNOWN, { _gone: { skills: ids(0, 800) } }, { _gone: { skills: ids(200, 1200) } }).value._gone.skills;
  is(more.length, 1000, 'capped at 1000');
  assert.ok(!more.includes('g0000') && !more.includes('g0199'), 'the oldest went');
  assert.ok(more.includes('g1199') && more.includes('g0799') && more.includes('g0200'), 'the newest of both stayed');
  // The newest may come last in the union (theirs first, then mine's): they stay all the same.
  const late = m3(r, r.UNKNOWN, { _gone: { skills: ids(200, 1200) } }, { _gone: { skills: ids(0, 800) } }).value._gone.skills;
  is(late.length, 1000);
  assert.ok(late.includes('g1199') && late.includes('g1000') && !late.includes('g0000') && !late.includes('g0199'), 'the oldest went, not the newest');
});

/* ================= merge3: the other kinds ================= */

test('merge3: device keys are never taken, also where theirs is taken whole', async () => {
  const r = await rules();
  // Mine unchanged since the base (rule 3): theirs is taken, but the model lists, the sidebar and the automatic model
  // stay this device's. This is what the phone's changed model list at start did to the laptop's settings.
  const base = { theme: 'dark', sideClosed: false, models: { anthropic: [{ id: 'claude-haiku-5-5' }] } };
  const theirs = { theme: 'light', sideClosed: true, models: { anthropic: [{ id: 'claude-opus-6' }] }, _auto: { provider: 'anthropic', model: 'claude-opus-6' } };
  same(m3(r, base, base, theirs).value, { theme: 'light', sideClosed: false, models: base.models });
  // Equal copies (rule 6) and a side that alone has an object (rule 7) the same way.
  same(m3(r, r.UNKNOWN, { theme: 'a', sideClosed: true }, { theme: 'a', sideClosed: true }).value, { theme: 'a', sideClosed: true });
});

test('merge3: the lock is never touched, also where mine is taken whole', async () => {
  const r = await rules();
  const L1 = { salt: 's1' }, L2 = { salt: 's2' };
  // Theirs unchanged since the base (rule 4): mine is taken, but the lock stays theirs.
  same(m3(r, { theme: 'a', lock: L1 }, { theme: 'b', lock: L2 }, { theme: 'a', lock: L1 }).value, { theme: 'b', lock: L1 });
  same(m3(r, { theme: 'a' }, { theme: 'b', lock: L2 }, { theme: 'a' }).value, { theme: 'b' }, 'a lock only mine has is not added');
});

test('merge3: saved passwords keep mergePasswords\' rules', async () => {
  const r = await rules();
  const item = (id, t) => ({ id, name: id, updatedAt: t }), NOW = Date.UTC(2026, 11, 24);
  const mine = { items: [item('a', 5), item('b', 5)], gone: [{ id: 'c', at: 9 }] }, theirs = { items: [item('a', 7), item('c', 8), item('d', 1)], gone: [{ id: 'b', at: 6 }] };
  const out = r.merge3(r.UNKNOWN, frozen({ passwords: copy(mine) }), frozen({ passwords: copy(theirs) }), r.SETTINGS_SCHEMA, '', { now: NOW, dev: 'x' });
  same(out.value.passwords, r.mergePasswords(mine, theirs, NOW).passwords);
  same(out.asides, []);
  // With a base the same: they merge item by item, with their own deletions.
  same(r.merge3({ passwords: copy(mine) }, { passwords: copy(mine) }, { passwords: copy(theirs) }, r.SETTINGS_SCHEMA, '', { now: NOW }).value.passwords,
    r.mergePasswords(mine, theirs, NOW).passwords);
  same(m3(r, r.UNKNOWN, { theme: 'a' }, { theme: 'a' }).value, { theme: 'a' }, 'settings without saved passwords stay without');
});

test('merge3: asides are a union by id; merging twice gives one aside; a dismissed aside stays dismissed', async () => {
  const r = await rules();
  const once = m3(r, r.UNKNOWN, { system: 'mine' }, { system: 'theirs' });
  is(once.value.asides.length, 1);
  // The same merge again, now with the aside in mine: still one.
  const twice = m3(r, r.UNKNOWN, { system: 'mine', asides: once.value.asides }, { system: 'theirs' });
  same(twice.value.asides, once.value.asides);
  // Dismissed on another device: the dismissal wins over the live aside, and the merge does not bring it back.
  const dismissed = { id: once.asides[0].id, dismissed: 2000 };
  const again = m3(r, r.UNKNOWN, { system: 'mine', asides: once.value.asides }, { system: 'theirs', asides: [dismissed] });
  same(again.value.asides, [dismissed]);
  // Asides of both sides are kept, also with a base.
  const other = { id: 'x1', at: 1, dev: 'laptop', path: 'name', value: 'Bob', why: 'both-changed' };
  same(m3(r, { theme: 'a' }, { theme: 'a', asides: [other] }, { theme: 'b' }).value.asides, [other]);
  // The list of asides merged on its own (path 'asides') is the same union.
  const first = once.value.asides[0];
  same(r.merge3(frozen([]), frozen([first]), frozen([other]), r.SETTINGS_SCHEMA, 'asides').value, [other, first]);
  same(r.merge3(null, frozen([first]), frozen([dismissed]), r.SETTINGS_SCHEMA, 'asides').value, [dismissed]);
});

test('merge3: nothing given is changed, and the clock is not read', async () => {
  const r = await rules();
  const realDate = global.Date;
  global.Date = class { constructor() { throw new Error('the clock was read'); } static now() { throw new Error('the clock was read'); } };
  try {
    const base = frozen({ theme: 'a', skills: [skill('a', 'A', 'x')], saved: { local: 1 }, keys: { openai: 'k' } });
    const mine = frozen({ theme: 'b', skills: [skill('a', 'A', 'y'), skill('b', 'B', 'z')], saved: { local: 3 }, keys: { openai: 'k2' }, _gone: { prompts: ['p'] } });
    const theirs = frozen({ theme: 'c', skills: [skill('a', 'A', 'w')], saved: { local: 2 }, keys: { openai: 'k3' }, prompts: [{ id: 'p', name: 'x', text: 'y' }] });
    for (const b of [base, r.UNKNOWN]) r.merge3(b, mine, theirs, r.SETTINGS_SCHEMA);
    const out = r.merge3(r.UNKNOWN, mine, theirs, r.SETTINGS_SCHEMA);
    same(out.asides.map(a => [a.at, a.dev]), out.asides.map(() => [0, '']), 'without ctx an aside has at 0 and dev \'\'');
    r.formChanges(frozen({ a: 1, b: { c: 2 } }), frozen({ a: 2, b: { c: 2 } }));
    r.chooseModel(frozen({ stored: { provider: 'openai', model: 'x' }, lists: { openai: [{ id: 'y' }] }, locked: false, loaded: true, ready: () => true }));
  } finally { global.Date = realDate; }
});

test('merge3: four arguments, as the probes call it; null is no base, like UNKNOWN; the schemas by name', async () => {
  const r = await rules();
  const spent = { theme: 'dark', spend: { days: { d1: { m: { n: 3 } } } } };
  is(r.merge3(r.UNKNOWN, frozen(copy(spent)), frozen(copy(spent)), r.SETTINGS_SCHEMA).value.spend.days.d1.m.n, 3);
  same(r.merge3(null, frozen({ saved: { local: 3 } }), frozen({ saved: { local: 3 } }), 'settings').value, { saved: { local: 3 } }, 'null is no base: 3, not 6');
  same(r.merge3(undefined, frozen({ saved: { local: 3 } }), frozen({ saved: { local: 5 } }), 'settings').value, { saved: { local: 5 } });
  // test/helpers/p1-model.mjs names the schema 'settings' or 'projects'.
  const p = r.merge3(null, frozen([{ id: 'p1', name: 'Trip', instructions: 'a' }]), frozen([{ id: 'p1', name: 'Trip', instructions: 'b' }]), 'projects');
  same(p.value, [{ id: 'p1', name: 'Trip', instructions: 'b' }]);
  same(p.asides.map(a => a.path), ['#p1.instructions']);
  same(r.merge3(null, frozen({ sideClosed: true, theme: 'a' }), frozen({ sideClosed: false, theme: 'b' }), 'settings').value, { sideClosed: true, theme: 'b' }, 'by name, a device key stays');
  const color = r.merge3(null, frozen([{ id: 'p1', name: 'Trip', color: 'red' }]), frozen([{ id: 'p1', name: 'Trip', color: 'blue' }]), 'projects');
  same([color.value[0].color, color.asides, color.notes], ['blue', [], [{ code: 'kept-theirs', path: '#p1.color' }]], 'by name, a colour is a value');
  // path names where the values are: it goes before every path of an aside.
  same(r.merge3(null, frozen({ openai: 'a' }), frozen({ openai: 'b' }), r.SETTINGS_SCHEMA, 'keys').asides.map(a => a.path), ['keys.openai']);
});

/* ================= the saved passwords that turning encryption off deleted ================= */

// Turning encryption off deletes every saved password, here and, through the settings without a lock, on the other
// devices (ui/lock.js). The settings keep when that was (passwordsGone), so that a device that still holds older ones (it
// was offline or locked all along, and comes back once encryption is on again) brings none of them back (SYNC entry, the
// vault page's line of 2b).
test('passwordsGone: the later of the two times is kept, without an aside, with a base and without one', async () => {
  const r = await rules();
  is(r.SETTINGS_SCHEMA('passwordsGone'), 'max');
  for (const [m, t] of [[5, 9], [9, 5]]) {
    const x = m3(r, r.UNKNOWN, { theme: 'dark', passwordsGone: m }, { theme: 'dark', passwordsGone: t });
    same([x.value.passwordsGone, x.asides, x.notes], [9, [], []], `${m} and ${t}, without a base`);
    const y = m3(r, { passwordsGone: 7 }, { passwordsGone: m }, { passwordsGone: t });
    is(y.value.passwordsGone, 9, `${m} and ${t}, with a base`);
  }
  is(m3(r, r.UNKNOWN, { theme: 'dark' }, { theme: 'dark', passwordsGone: 4 }).value.passwordsGone, 4, 'only on one side');
  is(m3(r, r.UNKNOWN, { theme: 'dark', passwordsGone: 4 }, { theme: 'dark' }).value.passwordsGone, 4, 'only on the other side');
});

test('passwordsAfter: the saved passwords from before encryption was turned off are left out, later ones stay', async () => {
  const r = await rules();
  const p = frozen({ items: [{ id: 'a', name: 'Shop', updatedAt: 100 }, { id: 'b', name: 'Bank', updatedAt: 200 }, { id: 'c', name: 'Mail', updatedAt: 300 }],
    gone: [{ id: 'd', at: 150 }, { id: 'e', at: 250 }] });
  same(r.passwordsAfter(p, 200), { items: [{ id: 'c', name: 'Mail', updatedAt: 300 }], gone: [{ id: 'e', at: 250 }] }, 'what is not later than the time goes');
  is(r.passwordsAfter(p, undefined), p, 'without a time: as they are');
  is(r.passwordsAfter(undefined, 200), undefined, 'none: none');
  same(r.passwordsAfter({ items: [{ id: 'x' }] }, 1), { items: [], gone: [] }, 'an item without a time is from before');
});

/* ================= the proof that encryption was turned off (step L3b) ================= */

// Turning encryption off leaves a proof in the readable settings, sealed with the key of the lock it ends (lockEnd,
// ui/lock.js turnLockOff): a device follows 'turned off' only when it opens with its key and names its lock (core/sync.js).
// It is kind lock: a merge never moves it (theirs stands, as for the lock), it goes up with settings that have no lock,
// and settings with a lock never carry it, so turning the lock on again removes it from the account.
test('lockEnd, the proof that encryption was turned off: kind lock, sent only without a lock, and a merge keeps the account\'s', async () => {
  const r = await rules();
  is(r.SETTINGS_SCHEMA('lockEnd'), 'lock');
  const proof = { iv: 'aXY=', data: 'ZGF0YQ==' }, other = { iv: 'b3RoZXI=', data: 'b3RoZXI=' };
  same(r.syncedSettings(frozen({ theme: 'dark', lockEnd: proof })), { theme: 'dark', lockEnd: proof }, 'without a lock it goes up');
  same(r.syncedSettings(frozen({ theme: 'dark', lockEnd: proof, lock: { salt: 'F', check: {} } })), { theme: 'dark', lock: { salt: 'F', check: {} } },
    'with a lock it does not: turning the lock on again removes it');
  for (const b of [r.UNKNOWN, { theme: 'dark', lockEnd: other }]) {
    const x = m3(r, b, { theme: 'dark', lockEnd: other }, { theme: 'dark', lockEnd: proof });
    same([x.value.lockEnd, x.asides], [proof, []], 'theirs stands, nothing aside');
    same(m3(r, b, { theme: 'dark', lockEnd: proof }, { theme: 'dark' }).value.lockEnd, undefined, 'gone from theirs: gone');
  }
  // what this device keeps of addresses it has not confirmed never leaves it
  same(r.syncedSettings(frozen({ theme: 'dark', _unconfirmed: { localUrl: 'https://x.example.test/v1' } })), { theme: 'dark' });
});

/* ================= the schemas ================= */

// Every key of S the page's code uses: git grep -h -o -P '(?<![A-Za-z0-9_$.])S\.[A-Za-z_$]+' -- web/app | sort -u, at
// 8304717 (after mc-now, vault-use, fix-3-lock-memory, keep-place, sweep and the server part), with where it is used.
const SETTINGS_KEYS = {
  allModels: 'ui/modelmenu.js: Show older and dated models, a choice of the person', allowed: 'features/save-tokens.js: the models Save tokens may use',
  apiKey: 'core/settings.js: the key of the first version, moved into keys.anthropic', autoTitle: 'ui/settings.js', compare: 'features/compare.js',
  connectors: 'features/connectors.js', council: 'features/council.js', effort: 'chat/send.js', effortOk: 'chat/send.js: the effort a model accepted, learned here',
  fileHint: 'ui/settings.js', imageModel: 'features/visuals.js', imageModels: 'features/visuals.js: the image models the service listed',
  keys: 'core/settings.js', localKey: 'core/settings.js', localUrl: 'core/settings.js', lock: 'ui/lock.js', look: 'ui/appearance.js', mask: 'features/mask.js',
  lockEnd: 'ui/lock.js: the proof, sealed with the key of the lock it ends, that encryption was turned off (step L3b)',
  maskSeen: 'features/mask.js', maxTokens: 'chat/send.js', memory: 'features/memory.js', model: 'chat/models.js', modelPicked: 'ui/modelmenu.js',
  models: 'chat/models.js: the model lists fetched here', name: 'ui/settings.js', passwords: 'core/passwords.js',
  passwordsGone: 'ui/lock.js: when encryption was last turned off, which deleted every saved password', planMode: 'features/plan.js',
  planLimit: 'features/plan.js: Pause after, how many requests a run of a work plan asks before it pauses',
  planReview: 'features/plan.js', prices: 'features/costs.js: the prices the person wrote', prompts: 'features/prompts.js', provider: 'chat/models.js',
  readLinks: 'features/links.js', research: 'features/web.js', sandbox: 'sandbox/envs.js', saveExtreme: 'features/save-tokens.js',
  saveLocal: 'features/save-tokens.js', saveTokens: 'features/save-tokens.js', saveWeb: 'features/web.js', saved: 'features/save-tokens.js',
  services: 'features/services.js', sideClosed: 'ui/sidebar.js: the sidebar of this device', skills: 'features/skills.js', spend: 'features/costs.js',
  system: 'ui/settings.js', theme: 'ui/theme.js', tierModels: 'core/settings.js', vaultOpts: 'features/vault.js', voice: 'features/voice.js',
  webSearch: 'features/web.js', toolsetOk: 'chat/send.js: the Claude models this browser saw refuse the computer toolset',
  pairedTold: 'sandbox/tool.js: the paired devices this browser said once what is kept of their use',
};
// The keys sync itself adds (SYNC-DESIGN 5.3, 5.10): the automatic model of this device, the asides, the removals, the
// sealed secrets that travel with the settings while encryption is on, and the addresses this device took from the
// readable settings without the passphrase vouching for them (_unconfirmed, step L3b: no key goes to them until the person
// confirms them).
const SYNC_KEYS = { _auto: 'device', asides: 'asides', _gone: 'gone', vault: 'lock', _unconfirmed: 'device' };
const DEVICE = ['sideClosed', 'imageModels', 'effortOk', '_auto', '_unconfirmed', 'toolsetOk', 'pairedTold'];

test('SETTINGS_SCHEMA: every S.<key> used in the code has a kind', async () => {
  const r = await rules();
  const KINDS = ['device', 'lock', 'passwords', 'asides', 'gone', 'text', 'value', 'object', 'list', 'set', 'counter', 'max'];
  for (const key of Object.keys(SETTINGS_KEYS)) assert.ok(KINDS.includes(r.SETTINGS_SCHEMA(key)), `${key} (${SETTINGS_KEYS[key]}) has no kind: it is ${r.SETTINGS_SCHEMA(key)}`);
  for (const [key, kind] of Object.entries(SYNC_KEYS)) is(r.SETTINGS_SCHEMA(key), kind, key);
  // The device keys by name: what a device fetches or decides for itself. Nothing else is device.
  same(Object.keys({ ...SETTINGS_KEYS, ...SYNC_KEYS }).filter(k => r.SETTINGS_SCHEMA(k) === 'device').sort(), [...DEVICE].sort());
  is(r.SETTINGS_SCHEMA('lock'), 'lock'); is(r.SETTINGS_SCHEMA('passwords'), 'passwords');
  // The models: the lists a device fetched are its own (E2: a list fetched anew is no change by the person); the ones
  // taken from a catalog are a pick.
  is(r.SETTINGS_SCHEMA('models'), 'object');
  for (const p of ['anthropic', 'openai', 'deepseek', 'gemini', 'local', 'own-abc1']) is(r.SETTINGS_SCHEMA('models.' + p), 'device', p);
  is(r.SETTINGS_SCHEMA('models.openrouter'), 'value');
  // A key that is not listed is unknown, so the first assertion fails for it until it gets a kind.
  for (const key of ['somethingNew', 'constructor', 'toString', '__proto__']) is(r.SETTINGS_SCHEMA(key), 'unknown', key);
});

test('SETTINGS_SCHEMA: every S.<key> the code names is one of those keys', () => {
  // So that a setting added later gets a decision when it is written: a key found here that is not in SETTINGS_KEYS
  // needs a kind in core/sync-rules.js SETTINGS_SCHEMA and a line in SETTINGS_KEYS.
  const files = [], walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f); else if (f.endsWith('.js')) files.push(f); } };
  walk(APP);
  const found = new Map();
  for (const f of files) {
    const code = fs.readFileSync(f, 'utf8');
    for (const m of code.matchAll(/(?<![\w$.])S\.([A-Za-z_$][\w$]*)/g)) if (!found.has(m[1])) found.set(m[1], path.relative(APP, f));
    // features/setting-places.js names some keys in a list: for (const k of [...]) ... S[k]
    for (const m of code.matchAll(/for \(const k of \[([^\]]*)\]\)[^\n]*\bS\[k\]/g)) for (const k of m[1].match(/[A-Za-z_$][\w$]*/g) || []) if (!found.has(k)) found.set(k, path.relative(APP, f));
  }
  assert.ok(found.size >= 40, `the search found ${found.size} keys: it searched`);
  const missing = [...found].filter(([key]) => !Object.hasOwn(SETTINGS_KEYS, key) && !Object.hasOwn(SYNC_KEYS, key)).map(([key, f]) => `${key} (${f})`);
  same(missing, [], 'keys of S that SETTINGS_SCHEMA has no decision for');
});

test('SETTINGS_SCHEMA: the models of a service with a catalog sync, the lists of every other service stay on the device', () => {
  // core/providers.js marks with catalog: true a service whose models the person takes from a catalog (refreshModels never
  // asks for them): those are a choice. A service that gets a catalog later needs a row in SETTINGS_SCHEMA, or its picks
  // would stay on one device; this test fails for it.
  const code = fs.readFileSync(path.join(APP, 'core', 'providers.js'), 'utf8');
  const catalogs = [...code.matchAll(/^\s{2}([a-z][\w-]*): \{[^\n]*(?:\n(?!\s{2}[a-z][\w-]*: \{)[^\n]*)*?catalog: true/gm)].map(m => m[1]);
  same(catalogs, ['openrouter'], 'the services with a catalog');
  return rules().then(r => { for (const p of catalogs) assert.notStrictEqual(r.SETTINGS_SCHEMA('models.' + p), 'device', p); });
});

test('SETTINGS_SCHEMA: the paths of 5.3 below the keys', async () => {
  const r = await rules();
  const rows = {
    'keys.openai': 'text', 'skills#abc.name': 'text', 'skills#abc.instructions': 'text', 'skills#abc.on': 'value', 'memory.items#m1.text': 'text',
    'memory.on': 'value', 'compare.on': 'value', 'compare.models': 'set', 'voice.lang': 'value', 'sandbox.on': 'value', 'mask.on': 'value',
    'tierModels.fast': 'value', 'spend.days.2026-12-24.m.in': 'counter', 'spend.days.d.m.out': 'counter', 'spend.days.d.m.n': 'counter',
    'spend.days.d.m.cr': 'counter', 'spend.days.d.m.cw': 'counter', 'spend.asked': 'value',
    'saved.local': 'counter', 'saved.trimmed': 'counter', 'spend.budget': 'value', 'skills': 'list', 'connectors': 'list', 'memory.items': 'list',
    'prompts': 'list', 'council.agents': 'list', 'services': 'list', 'sandbox.envs': 'list', 'keys': 'object', 'memory': 'object', 'compare': 'object',
    'voice': 'object', 'sandbox': 'object', 'council': 'object', 'mask': 'object', 'tierModels': 'object', 'spend': 'object', 'saved': 'object',
    'mask.words': 'set', 'council.svcs': 'set', 'maskSeen.abc': 'set', 'look.accent': 'value', 'council.agents#a1.role': 'text', 'council.agents#a1.model': 'value',
  };
  for (const [p, kind] of Object.entries(rows)) is(r.SETTINGS_SCHEMA(p), kind, p);
});

test('PROJECTS_SCHEMA: the projects are a list; name and instructions are texts, files a list, color, icon and envId values', async () => {
  const r = await rules();
  const rows = { projects: 'list', 'projects#p1': 'object', 'projects#p1.name': 'text', 'projects#p1.instructions': 'text', 'projects#p1.files': 'list',
    'projects#p1.kb': 'list', 'projects#p1.kb#d1.name': 'text', 'projects#p1.color': 'value', 'projects#p1.icon': 'value', 'projects#p1.envId': 'value',
    '#p1.name': 'text', '#p1.kb': 'list' };
  for (const [p, kind] of Object.entries(rows)) is(r.PROJECTS_SCHEMA(p), kind, p);
  // Two devices that changed different projects keep both; one removed with a base goes; a file added on both stays.
  const exam = { id: 'p1', name: 'Exam', instructions: 'Old instructions', kb: [{ id: 'd1', name: 'a.pdf', size: 1, at: 1 }] }, trip = { id: 'p2', name: 'Trip', instructions: 'x' };
  const base = [exam, trip];
  const laptop = [{ ...exam, instructions: 'New instructions' }, trip], phone = [exam, { id: 'p3', name: 'New on B', instructions: 'y' }];
  const out = r.merge3(frozen(copy(base)), frozen(copy(phone)), frozen(copy(laptop)), r.PROJECTS_SCHEMA, 'projects');
  same(out.value, [{ ...exam, instructions: 'New instructions' }, { id: 'p3', name: 'New on B', instructions: 'y' }], 'the edit stays, the deleted project does not come back');
  const files = r.merge3(null, frozen([{ ...exam, kb: [...exam.kb, { id: 'd2', name: 'b.pdf', size: 2, at: 2 }] }]), frozen([{ ...exam, kb: [...exam.kb, { id: 'd3', name: 'c.pdf', size: 3, at: 3 }] }]), r.PROJECTS_SCHEMA, 'projects');
  same(files.value[0].kb.map(d => d.id), ['d1', 'd3', 'd2']);
  // The projects with their removals beside them ({projects, _gone}): a project removed elsewhere does not come back
  // from a merge without a base.
  const kept = r.merge3(null, frozen({ projects: [exam, trip] }), frozen({ projects: [exam], _gone: { projects: ['p2'] } }), r.PROJECTS_SCHEMA);
  same(kept.value.projects, [exam]); same(kept.asides.map(a => [a.path, a.why]), [['projects#p2', 'removed-elsewhere']]);
});

/* ================= formChanges ================= */

test('formChanges: nothing touched gives nothing', async () => {
  const r = await rules();
  const filled = frozen({ system: 'Answer in Dutch.', name: 'Ann', theme: 'dark', keys: { openai: 'sk-1' } });
  same(r.formChanges(filled, frozen(copy(filled))), []);
});

test('formChanges: one field', async () => {
  const r = await rules();
  same(r.formChanges(frozen({ system: '', name: 'Ann', theme: 'dark' }), frozen({ system: '', name: 'Anna', theme: 'dark' })), ['name']);
  same(r.formChanges(frozen({ keys: { openai: '', deepseek: 'd' } }), frozen({ keys: { openai: 'sk-new', deepseek: 'd' } })), ['keys.openai'], 'a path below');
  same(r.formChanges(frozen({ name: 'Ann' }), frozen({ name: 'Ann', maxTokens: 4096 })), ['maxTokens'], 'a field that was not filled in');
});

test('formChanges: changed and changed back gives nothing', async () => {
  const r = await rules();
  const filled = frozen({ system: 'a', compare: { models: ['x', 'y'] } });
  // The person typed in the field and took it out again, and picked another model and the first again.
  same(r.formChanges(filled, frozen({ system: 'a', compare: { models: ['x', 'y'] } })), []);
  // A form filled before a pull holds the old values: Done on another page writes nothing back (settings-form-overwrites-synced).
  const stale = frozen({ system: '', name: '', keys: {} });
  same(r.formChanges(stale, frozen(copy(stale))), []);
});

/* ================= chooseModel (5.10) ================= */

const LISTS = Object.freeze({ anthropic: [{ id: 'claude-haiku-5-5' }, { id: 'claude-opus-6' }], openai: [{ id: 'gpt-6-luna' }, { id: 'gpt-6' }], deepseek: [{ id: 'deepseek-chat' }] });
const readyOnly = (...ps) => p => ps.includes(p);
const choose = (r, o) => r.chooseModel(frozen({ lists: LISTS, locked: false, loaded: true, ready: readyOnly('anthropic', 'openai'), ...o }));

test('chooseModel row 1: locked or not loaded, the stored choice as it is (lock-resets-model)', async () => {
  const r = await rules();
  const stored = { provider: 'openai', model: 'gpt-6-luna' };
  // Locked at start: the keys are sealed, so no service is ready; the choice stays and nothing falls back.
  same(choose(r, { stored, locked: true, ready: () => false }), { provider: 'openai', model: 'gpt-6-luna', auto: false, save: false });
  same(choose(r, { stored, loaded: false, ready: () => false }), { provider: 'openai', model: 'gpt-6-luna', auto: false, save: false });
  // The finding itself: Claude through this site needs no key, so it is ready while the OpenAI key is still sealed. The
  // choice stays OpenAI, never Claude Haiku.
  same(choose(r, { stored, locked: true, ready: readyOnly('anthropic') }), { provider: 'openai', model: 'gpt-6-luna', auto: false, save: false });
  same(choose(r, { stored, loaded: false, ready: readyOnly('anthropic') }), { provider: 'openai', model: 'gpt-6-luna', auto: false, save: false });
  same(choose(r, { stored: { provider: 'anthropic', model: 'claude-opus-6' }, locked: true, lists: {} }), { provider: 'anthropic', model: 'claude-opus-6', auto: false, save: false }, 'Lock now with the lists gone');
});

test('chooseModel row 2: a ready service whose list has the model: the stored choice', async () => {
  const r = await rules();
  same(choose(r, { stored: { provider: 'openai', model: 'gpt-6-luna' } }), { provider: 'openai', model: 'gpt-6-luna', auto: false, save: false });
  same(choose(r, { stored: { provider: 'anthropic', model: 'claude-opus-6' } }), { provider: 'anthropic', model: 'claude-opus-6', auto: false, save: false });
});

test('chooseModel row 3: a ready service whose list lacks the model: the first of its list, automatic', async () => {
  const r = await rules();
  same(choose(r, { stored: { provider: 'anthropic', model: 'claude-sonnet-1' } }), { provider: 'anthropic', model: 'claude-haiku-5-5', auto: true, save: false });
  same(choose(r, { stored: { provider: 'anthropic', model: '' } }), { provider: 'anthropic', model: 'claude-haiku-5-5', auto: true, save: false }, 'none chosen yet');
  // A list that is not known yet cannot tell: the stored choice stays.
  same(choose(r, { stored: { provider: 'openai', model: 'gpt-7' }, lists: { openai: [] } }), { provider: 'openai', model: 'gpt-7', auto: false, save: false });
});

test('chooseModel row 4: a service that is not ready: the first ready one and its first model, automatic', async () => {
  const r = await rules();
  same(choose(r, { stored: { provider: 'deepseek', model: 'deepseek-chat' } }), { provider: 'anthropic', model: 'claude-haiku-5-5', auto: true, save: false });
  same(choose(r, { stored: { provider: 'deepseek', model: 'deepseek-chat' }, ready: readyOnly('openai') }), { provider: 'openai', model: 'gpt-6-luna', auto: true, save: false });
  // The order is that of the lists; ready may also be a list of the ready services, in their order.
  same(choose(r, { stored: { provider: 'deepseek', model: 'x' }, ready: ['openai', 'anthropic'] }), { provider: 'openai', model: 'gpt-6-luna', auto: true, save: false });
  // No service ready at all: nothing to fall back to, the stored choice stays.
  same(choose(r, { stored: { provider: 'deepseek', model: 'x' }, ready: () => false }), { provider: 'deepseek', model: 'x', auto: false, save: false });
});

test('chooseModel: a fallback is never saved; only the person\'s choice is', async () => {
  const r = await rules();
  for (const o of [{ stored: { provider: 'deepseek', model: 'x' } }, { stored: { provider: 'anthropic', model: 'old' } }, { stored: { provider: 'openai', model: 'gpt-6' } }, { stored: {}, locked: true }])
    is(choose(r, o).save, false, JSON.stringify(o));
  same(choose(r, { stored: { provider: 'anthropic', model: 'claude-haiku-5-5' }, picked: { provider: 'openai', model: 'gpt-6' } }), { provider: 'openai', model: 'gpt-6', auto: false, save: true });
  // Locked at start, then unlocked with the lists: the choice that was stored comes back, never Claude Haiku.
  const stored = { provider: 'openai', model: 'gpt-6-luna' };
  same(choose(r, { stored, locked: true, ready: () => false }), { ...stored, auto: false, save: false });
  same(choose(r, { stored }), { ...stored, auto: false, save: false });
});

// The commands that run without asking (web/app/sandbox/allow.js: S.sandbox.allow for the default environment, allow of
// each environment of one's own) are sets: an approval taken back on one device must not come back from another device
// that added one of its own before the two synced, as a value would (theirs stands, and the one removed here with it).
test('SETTINGS_SCHEMA: the commands that run without asking are sets, so one removed on a device stays removed', async () => {
  const r = await rules();
  is(r.SETTINGS_SCHEMA('sandbox.allow'), 'set');
  is(r.SETTINGS_SCHEMA('sandbox.envs#e1.allow'), 'set');
  is(r.SETTINGS_SCHEMA('sandbox.approve'), 'value', 'the other settings of the sandbox stay values');
  is(r.SETTINGS_SCHEMA('sandbox.envs#e1'), 'object');
  const day = { prefix: 'git status', until: 5000 };
  same(m3(r, { sandbox: { allow: ['a', 'b'] } }, { sandbox: { allow: ['a'] } }, { sandbox: { allow: ['a', 'b', 'c'] } }).value.sandbox.allow, ['a', 'c']);
  same(m3(r, { sandbox: { allow: ['a', day] } }, { sandbox: { allow: ['a'] } }, { sandbox: { allow: ['a', day, 'c'] } }).value.sandbox.allow, ['a', 'c'], 'an approval with an end is an item as well');
  const env = allow => ({ sandbox: { envs: [{ id: 'e1', name: 'Garden', allow }] } });
  same(m3(r, env(['a', 'b']), env(['a']), env(['a', 'b', 'c'])).value.sandbox.envs[0].allow, ['a', 'c']);
  // Without a base the two lists are one: nothing is lost.
  same(m3(r, r.UNKNOWN, env(['a']), env(['b'])).value.sandbox.envs[0].allow, ['b', 'a']);
});
