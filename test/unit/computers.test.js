'use strict';
// The rules of the computers of a chat (web/app/core/computers.js), checked without a browser.
//   node --test test/unit/computers.test.js
// A chat can have several computers switched on for its next message: chat.computers holds their environment ids in
// the order they were switched on ('' is Default), the main one last, and chat.envId keeps the main one for older
// pages, which know only envId. A chat without the list follows the environment for new chats (the design of several
// computers per chat, §2).
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'core', 'computers.js');
const load = () => import(pathToFileURL(FILE).href);
const copy = v => JSON.parse(JSON.stringify(v));
const reply = (steps, extra) => ({ role: 'assistant', content: [{ type: 'text', text: '…' }], ...(steps ? { steps } : {}), ...extra });
const user = text => ({ role: 'user', content: [{ type: 'text', text }] });
const cmd = (computer, extra) => ({ t: 'cmd', command: 'ls', ...(computer === undefined ? {} : { computer }), exit: 0, done: true, ...extra });
// The two chats of the design's examples (§2.4): one of an older page, one of the new page with two computers.
const OLD = { id: 'k1', title: 'Old', envId: 'equiet', messages: [user('hi'), reply([cmd()])] };
const NEW = { id: 'k2', title: 'New', computers: ['', 'equiet'], envId: 'equiet', messages: [user('Compare the two'),
  reply([cmd('', { command: 'hostname', computerName: 'Default' }), cmd('equiet', { computerName: 'Quiet room' })], { computers: ['', 'equiet'] })] };

test('the module needs no page: it imports nothing and gives exactly the rules of the design', async () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.doesNotMatch(src, /^\s*(import|export\s[^\n]*\sfrom)\s/m, 'the rules import nothing');
  assert.doesNotMatch(src, /\bimport\(/, 'the rules load nothing');
  assert.doesNotMatch(src, /\b(document|window|localStorage|sessionStorage|fetch|setTimeout)\b/, 'the rules touch no page, storage or network');
  const m = await load();
  assert.deepStrictEqual(Object.keys(m).sort(), ['MAX_COMPUTERS', 'UNNAMED', 'carriesOut', 'computersOf', 'envKey', 'factsOf', 'kindOf', 'mainOf', 'mergeStamps', 'mergeSwitches', 'offerOf', 'pinOf', 'reachesMore', 'screenOf', 'seenBefore', 'stampsOf', 'switched', 'usedIn']);
  assert.strictEqual(m.MAX_COMPUTERS, 12);
});

test('a chat of an older page has the one computer of its envId', async () => {
  const { computersOf, mainOf } = await load();
  const old = copy(OLD);
  assert.deepStrictEqual(computersOf(old, 'artex'), ['equiet']);
  assert.strictEqual(mainOf(old, 'artex'), 'equiet');
  assert.deepStrictEqual(old, OLD, 'reading the computers changes nothing in the chat');
  // An older page that pinned a chat to Default wrote envId ''; that is a computer too, not "follow the default".
  assert.deepStrictEqual(computersOf({ id: 'k3', envId: '', messages: [] }, 'artex'), ['']);
  assert.strictEqual(mainOf({ id: 'k3', envId: '', messages: [] }, 'artex'), '');
  // A list that is not a list is not the new page's list: the envId still says where the chat runs.
  assert.deepStrictEqual(computersOf({ computers: 'equiet', envId: 'artex' }, ''), ['artex']);
  assert.deepStrictEqual(computersOf({ computers: null, envId: 'artex' }, ''), ['artex']);
});

test('a chat that never ran a command follows the environment for new chats', async () => {
  const { computersOf, mainOf } = await load();
  const fresh = { id: 'n1', title: '', messages: [] };
  assert.deepStrictEqual(computersOf(fresh, 'equiet'), ['equiet']);
  assert.strictEqual(mainOf(fresh, 'equiet'), 'equiet');
  assert.deepStrictEqual(computersOf(fresh, ''), ['']);
  assert.deepStrictEqual(computersOf(fresh), [''], 'without an environment for new chats it is Default');
  for (const bad of [null, undefined, 5, {}, ['equiet']]) assert.deepStrictEqual(computersOf(fresh, bad), [''], `forNew ${JSON.stringify(bad)}`);
  // An envId that is not a string is no envId.
  assert.deepStrictEqual(computersOf({ envId: null, messages: [] }, 'equiet'), ['equiet']);
  assert.deepStrictEqual(computersOf({ envId: 7, messages: [] }, 'equiet'), ['equiet']);
  // Before a chat exists (the screen of a new chat) there is no chat at all.
  assert.deepStrictEqual(computersOf(null, 'equiet'), ['equiet']);
  assert.deepStrictEqual(computersOf(undefined), ['']);
  assert.strictEqual(mainOf(null, 'artex'), 'artex');
  // The chat follows the default of now: when the default changes, so do its computers.
  assert.deepStrictEqual(computersOf(fresh, 'artex'), ['artex']);
});

test('an envId outside the list is added as the main computer', async () => {
  const { computersOf, mainOf } = await load();
  // An older page moved the chat to Quiet room: it wrote envId and left the list as it was.
  const moved = { computers: ['', 'artex'], envId: 'equiet' };
  assert.deepStrictEqual(computersOf(moved, ''), ['', 'artex', 'equiet']);
  assert.strictEqual(mainOf(moved, ''), 'equiet');
  assert.deepStrictEqual(moved, { computers: ['', 'artex'], envId: 'equiet' }, 'reading changes nothing in the chat');
  assert.deepStrictEqual(computersOf({ computers: ['equiet'], envId: '' }), ['equiet', ''], 'Default too');
  // An envId that is in the list but not its last one: this page always writes the main one into envId, so an older page
  // (or a merge) wrote it, and it is the main one, where that page runs the chat. It moves to the end; nothing goes.
  assert.deepStrictEqual(computersOf({ computers: ['', 'equiet'], envId: '' }), ['equiet', '']);
  assert.strictEqual(mainOf({ computers: ['', 'equiet'], envId: '' }), '');
  assert.deepStrictEqual(computersOf({ computers: ['', 'equiet', 'eopen'], envId: 'equiet' }), ['', 'eopen', 'equiet']);
  // An older page moved a chat to Open room and then to Default, which was on already: Open room stays, and Default is
  // the main one, as on the older page.
  const twice = { computers: ['', 'equiet'], envId: 'eopen' };
  assert.deepStrictEqual(computersOf(twice), ['', 'equiet', 'eopen']);
  twice.envId = '';
  assert.deepStrictEqual(computersOf(twice), ['equiet', '']);
  // The envId of this page's own writes is the last key: they read as they are.
  assert.deepStrictEqual(computersOf({ computers: ['', 'equiet'], envId: 'equiet' }), ['', 'equiet']);
  assert.deepStrictEqual(computersOf(copy(NEW), 'artex'), ['', 'equiet']);
  // Without an envId (or one that is not a string) nothing is added.
  assert.deepStrictEqual(computersOf({ computers: ['a', 'b'] }, 'artex'), ['a', 'b']);
  assert.deepStrictEqual(computersOf({ computers: ['a', 'b'], envId: 5 }, 'artex'), ['a', 'b']);
  // A full list stays at the most: the oldest goes, so that the one the older page chose is the main one.
  const twelve = Array.from({ length: 12 }, (_, i) => 'e' + i);
  assert.deepStrictEqual(computersOf({ computers: twelve, envId: 'equiet' }), [...twelve.slice(1), 'equiet']);
});

test('an empty list is no computer, whatever envId says', async () => {
  const { computersOf, mainOf } = await load();
  for (const chat of [{ computers: [], envId: 'equiet' }, { computers: [], envId: '' }, { computers: [] }]) {
    assert.deepStrictEqual(computersOf(chat, 'artex'), [], JSON.stringify(chat));
    assert.strictEqual(mainOf(chat, 'artex'), null, JSON.stringify(chat));
  }
  // The same chat with one switched on again has that one, and no other.
  assert.deepStrictEqual(computersOf({ computers: ['artex'], envId: 'artex' }, 'equiet'), ['artex']);
  assert.strictEqual(mainOf({ computers: ['artex'], envId: 'artex' }, 'equiet'), 'artex');
});

test('switching one on puts it last and envId follows', async () => {
  const { switched, computersOf, MAX_COMPUTERS } = await load();
  const chat = { id: 'c', computers: [''], envId: '' }, before = copy(chat);
  assert.deepStrictEqual(switched(chat, 'equiet', true), { computers: ['', 'equiet'], envId: 'equiet' });
  assert.deepStrictEqual(chat, before, 'switched only says what to write; it writes nothing itself');
  // One that is on already moves to the end: it becomes the main one.
  assert.deepStrictEqual(switched({ computers: ['equiet', ''], envId: '' }, 'equiet', true), { computers: ['', 'equiet'], envId: 'equiet' });
  // A chat that follows the default starts from the default it shows, and so does the screen of a new chat.
  assert.deepStrictEqual(switched({ id: 'n', messages: [] }, 'equiet', true, 'artex'), { computers: ['artex', 'equiet'], envId: 'equiet' });
  assert.deepStrictEqual(switched(null, 'equiet', true, ''), { computers: ['', 'equiet'], envId: 'equiet' });
  // A chat of an older page starts from its envId.
  assert.deepStrictEqual(switched(copy(OLD), '', true, 'artex'), { computers: ['equiet', ''], envId: '' });
  // Off: the rest keeps its order, and envId is the main one of the rest.
  assert.deepStrictEqual(switched({ computers: ['', 'equiet'], envId: 'equiet' }, '', false), { computers: ['equiet'], envId: 'equiet' });
  assert.deepStrictEqual(switched({ computers: ['', 'artex', 'equiet'], envId: 'equiet' }, 'equiet', false), { computers: ['', 'artex'], envId: 'artex' });
  // What is written reads back as the same computers.
  const c2 = { id: 'c2', messages: [] };
  Object.assign(c2, switched(c2, 'equiet', true, ''));
  Object.assign(c2, switched(c2, 'artex', true, 'equiet'));
  assert.deepStrictEqual(c2, { id: 'c2', messages: [], computers: ['', 'equiet', 'artex'], envId: 'artex' });
  assert.deepStrictEqual(computersOf(c2, 'equiet'), ['', 'equiet', 'artex']);
  // A full list stays at the most: switching on one more lets the oldest go.
  const twelve = Array.from({ length: MAX_COMPUTERS }, (_, i) => 'e' + i);
  assert.deepStrictEqual(switched({ computers: twelve, envId: 'e11' }, 'equiet', true), { computers: [...twelve.slice(1), 'equiet'], envId: 'equiet' });
});

test('switching the last one off leaves envId as it was', async () => {
  const { switched, computersOf, mainOf } = await load();
  const chat = { id: 'c', computers: ['equiet'], envId: 'equiet' };
  const out = switched(chat, 'equiet', false);
  assert.deepStrictEqual(out, { computers: [] });
  assert.ok(!('envId' in out), 'no envId to write: an older page keeps running the chat where it ran');
  Object.assign(chat, out);
  assert.strictEqual(chat.envId, 'equiet');
  assert.deepStrictEqual(computersOf(chat, 'artex'), []);
  assert.strictEqual(mainOf(chat, 'artex'), null);
  // The same for a chat that follows the default and one of an older page.
  assert.deepStrictEqual(switched({ id: 'n', messages: [] }, 'artex', false, 'artex'), { computers: [] });
  assert.deepStrictEqual(switched(copy(OLD), 'equiet', false), { computers: [] });
});

test('a switch given its time keeps when each computer was switched, the newest 24', async () => {
  const { switched, stampsOf } = await load();
  const chat = { id: 'c', computers: [''], envId: '' };
  assert.deepStrictEqual(switched(chat, 'equiet', true, '', 1000), { computers: ['', 'equiet'], envId: 'equiet', computersAt: { equiet: 1000 } });
  // Off too, and the times written before stay.
  const on = { ...chat, ...switched(chat, 'equiet', true, '', 1000) };
  assert.deepStrictEqual(switched(on, '', false, '', 2000), { computers: ['equiet'], envId: 'equiet', computersAt: { equiet: 1000, '': 2000 } });
  assert.deepStrictEqual(switched(on, 'equiet', false, '', 3000), { computers: [''], envId: '', computersAt: { equiet: 3000 } });
  const none = { ...on, ...switched(on, 'equiet', false, '', 3000) };
  assert.deepStrictEqual(switched(none, '', false, '', 4000), { computers: [], computersAt: { equiet: 3000, '': 4000 } });
  // Without a time nothing of it is written (what the rules wrote before).
  assert.deepStrictEqual(switched(chat, 'equiet', true, ''), { computers: ['', 'equiet'], envId: 'equiet' });
  // The newest 24 are kept.
  let c = { id: 'm', computers: [], computersAt: {} };
  for (let i = 0; i < 30; i++) c = { ...c, ...switched(c, 'e' + i, i % 2 === 0, '', 100 + i) };
  assert.deepStrictEqual(Object.keys(c.computersAt).sort(), Array.from({ length: 24 }, (_, i) => 'e' + (i + 6)).sort());
  // What is not a time, or not a key, is no time.
  assert.deepStrictEqual(stampsOf({ computersAt: { a: 5, b: 'x', c: NaN, d: null, ['y'.repeat(65)]: 7, '': 0 } }), { a: 5, '': 0 });
  for (const bad of [undefined, null, 5, 'x', [1, 2], { computersAt: [3] }, { computersAt: 'x' }]) assert.deepStrictEqual(stampsOf(bad), {}, JSON.stringify(bad));
});

test('two copies merged without a base: the copy that switched a computer last says whether it is on', async () => {
  const { switched, mergeSwitches, mergeStamps, computersOf } = await load();
  const before = { id: 'k', computers: ['', 'equiet'], envId: 'equiet' };
  const off = { ...before, ...switched(before, 'equiet', false, '', 2000) }, same = copy(before);
  // Switched off on one device; the other only wrote something: it stays off, both ways round.
  assert.deepStrictEqual(mergeSwitches(off, same), ['']);
  assert.deepStrictEqual(mergeSwitches(same, off), ['']);
  // Every one switched off stays off.
  const none = { ...off, ...switched(off, '', false, '', 2001) };
  assert.deepStrictEqual(mergeSwitches(none, same), []);
  assert.deepStrictEqual(mergeSwitches(same, none), []);
  // Switched on is kept, and the one switched on last is the main one.
  const on = { ...before, ...switched(before, 'efront', true, '', 2000) };
  assert.deepStrictEqual(mergeSwitches(on, same), ['', 'equiet', 'efront']);
  assert.deepStrictEqual(mergeSwitches(same, on), ['', 'equiet', 'efront']);
  const three = { id: 'k', computers: ['', 'equiet', 'efront'], envId: 'efront' };
  const on1 = { ...three, ...switched(three, 'eback', true, '', 2000) }, on2 = { ...three, ...switched(three, 'estill', true, '', 2100) };
  for (const [m, t] of [[on1, on2], [on2, on1]]) assert.deepStrictEqual(mergeSwitches(m, t), ['', 'equiet', 'efront', 'eback', 'estill']);
  // Two devices switch different ones off: both stay off.
  const b = { ...three, ...switched(three, 'efront', false, '', 2000) }, a = { ...three, ...switched(three, 'equiet', false, '', 2100) };
  for (const [m, t] of [[a, b], [b, a]]) assert.deepStrictEqual(mergeSwitches(m, t), ['']);
  // The same one switched off and then on again on the other device, later: on, and the main one.
  const again = { ...off, ...switched(off, 'equiet', true, '', 2500) };
  for (const [m, t] of [[off, again], [again, off]]) assert.deepStrictEqual(mergeSwitches(m, t), ['', 'equiet']);
  // Made Default the main one again, on one device: the order follows the times.
  const main = { ...before, ...switched(before, '', true, '', 3000) };
  for (const [m, t] of [[main, same], [same, main]]) assert.deepStrictEqual(mergeSwitches(m, t), ['equiet', '']);
  // Copies of a page that writes no time are a set, as before: theirs, then what only mine has.
  assert.deepStrictEqual(mergeSwitches({ computers: ['q'], envId: 'q' }, { computers: [''], envId: '' }), ['', 'q']);
  // A copy without a list adds nothing and takes nothing away; with neither, there is none.
  assert.deepStrictEqual(mergeSwitches({ envId: 'q' }, on), ['', 'equiet', 'efront']);
  assert.deepStrictEqual(mergeSwitches(on, { envId: 'q' }), ['', 'equiet', 'efront']);
  assert.strictEqual(mergeSwitches({ envId: 'q' }, { envId: '' }), undefined);
  // Junk in a list is dropped, as computersOf drops it.
  assert.deepStrictEqual(mergeSwitches({ computers: ['a', 5, 'a'] }, { computers: [null, 'b'] }), ['b', 'a']);
  // What comes out reads back as the computers.
  assert.deepStrictEqual(computersOf({ computers: mergeSwitches(off, same), envId: '' }), ['']);
  // The times of both, each computer's latest.
  assert.deepStrictEqual(mergeStamps(again, on), { equiet: 2500, efront: 2000 });
  assert.deepStrictEqual(mergeStamps({ computersAt: { a: 5, b: 9 } }, { computersAt: { a: 7, c: 1, d: 'x' } }), { a: 7, b: 9, c: 1 });
  assert.deepStrictEqual(mergeStamps({}, null), {});
  const frozenOn = Object.freeze({ ...on, computers: Object.freeze([...on.computers]), computersAt: Object.freeze({ ...on.computersAt }) });
  mergeSwitches(frozenOn, same); mergeStamps(frozenOn, same);
});

test('junk is dropped: other types, doubles, more than 12', async () => {
  const { computersOf, mainOf, switched, pinOf } = await load();
  const long = 'x'.repeat(65), edge = 'y'.repeat(64);
  const junk = { computers: ['a', 5, null, undefined, {}, ['b'], true, long, edge, 'b', 'a', ''], envId: '' };
  // A double keeps its last place, so the main one stays the main one.
  assert.deepStrictEqual(computersOf(junk), [edge, 'b', 'a', '']);
  assert.deepStrictEqual(computersOf({ computers: ['q', '', 'q'], envId: 'q' }), ['', 'q']);
  assert.strictEqual(mainOf({ computers: ['q', '', 'q'], envId: 'q' }), 'q');
  // More than 12: the last 12, counted after the doubles are gone.
  const fourteen = Array.from({ length: 14 }, (_, i) => 'e' + i);
  assert.deepStrictEqual(computersOf({ computers: fourteen, envId: 'e13' }), fourteen.slice(2));
  assert.deepStrictEqual(computersOf({ computers: [...fourteen.slice(0, 12), 'e0', 'e1', 'e0'], envId: 'e0' }), [...fourteen.slice(2, 12), 'e1', 'e0']);
  // A list of junk only is an empty list: no computer.
  assert.deepStrictEqual(computersOf({ computers: [5, null, long], envId: 'equiet' }), []);
  // An envId that is too long to be a key is not added.
  assert.deepStrictEqual(computersOf({ computers: ['a'], envId: long }), ['a']);
  // A key that is not one is never written.
  assert.deepStrictEqual(switched({ computers: ['a'], envId: 'a' }, 5, true), { computers: ['a'], envId: 'a' });
  assert.deepStrictEqual(switched({ computers: ['a'], envId: 'a' }, long, true), { computers: ['a'], envId: 'a' });
  assert.deepStrictEqual(pinOf({ id: 'n' }, ['', 5, '', long, 'q']), { computers: ['', 'q'], envId: 'q' });
  assert.strictEqual(pinOf({ id: 'n' }, [5, null]), null);
});

test('the offer keeps the last available ones up to the limit, the main one last', async () => {
  const { offerOf } = await load();
  const all = () => true, list = ['a', 'b', 'c', 'd'];
  assert.deepStrictEqual(offerOf(list, all), ['b', 'c', 'd'], 'three when the server does not say');
  assert.deepStrictEqual(offerOf(list, all, 2), ['c', 'd']);
  assert.deepStrictEqual(offerOf(list, all, 1), ['d']);
  assert.deepStrictEqual(offerOf(list, all, 10), list);
  for (const n of [0, -1]) assert.deepStrictEqual(offerOf(list, all, n), ['d'], `limit ${n}: still the main one`);
  for (const n of [NaN, null, 'many', Infinity]) assert.deepStrictEqual(offerOf(list, all, n), ['b', 'c', 'd'], `limit ${n}: three`);
  // One that cannot run is left out, and the ones before it move up.
  const seen = [];
  assert.deepStrictEqual(offerOf(list, k => { seen.push(k); return k !== 'c'; }), ['a', 'b', 'd']);
  assert.deepStrictEqual(seen, list, 'each key is asked about');
  // A main computer that cannot run no longer hides the others: the last one that can is the main one of the offer.
  assert.deepStrictEqual(offerOf(['', 'artex', 'gone'], k => k !== 'gone'), ['', 'artex']);
  // Default can always run, whatever the page says of it.
  assert.deepStrictEqual(offerOf(['', 'equiet'], k => k === 'equiet'), ['', 'equiet']);
  // So can a later second Default ('#2'), when the page asks whether its environment exists (envById('') is none).
  assert.deepStrictEqual(offerOf(['', '#2', 'equiet'], k => k === 'equiet'), ['', '#2', 'equiet'], 'a second Default too');
  assert.deepStrictEqual(list, ['a', 'b', 'c', 'd'], 'the list itself is left as it was');
});

test('with none available the offer is the main one alone, and an empty list offers nothing', async () => {
  const { offerOf } = await load();
  // The model and the person then get today's refusal for an environment that is gone.
  assert.deepStrictEqual(offerOf(['a', 'gone'], () => false), ['gone']);
  assert.deepStrictEqual(offerOf(['gone'], () => false, 3), ['gone']);
  assert.deepStrictEqual(offerOf([], () => true), []);
  assert.deepStrictEqual(offerOf([], () => false), []);
  for (const bad of [undefined, null, 'a', {}]) assert.deepStrictEqual(offerOf(bad, () => true), [], `a list ${JSON.stringify(bad)}`);
});

test('the pin writes what was offered and never touches a chat that has a list', async () => {
  const { pinOf, computersOf, offerOf } = await load();
  // The first command of a chat that follows the default: the computers that reply was offered.
  const fresh = { id: 'n', messages: [] }, keys = offerOf(computersOf(fresh, 'equiet'), () => true);
  // One computer is pinned the way an older page pins it, by envId alone, so that an older page's pick still moves the
  // chat: a person who never touched a switch does not get a second computer from it.
  const pin = pinOf(fresh, keys);
  assert.deepStrictEqual(pin, { envId: 'equiet' });
  // The default changed while the reply ran: the chat keeps what the reply was offered.
  Object.assign(fresh, pin);
  assert.deepStrictEqual(computersOf(fresh, 'artex'), ['equiet']);
  // An older page moves it later to Default (envId only): it runs on Default alone.
  fresh.envId = '';
  assert.deepStrictEqual(computersOf(fresh, 'artex'), ['']);
  // Several offered are pinned as a list, a copy of the offer, the main one last.
  const two = ['', 'equiet'], pins = pinOf({ id: 'd' }, two);
  assert.deepStrictEqual(pins, { computers: ['', 'equiet'], envId: 'equiet' });
  two.push('later');
  assert.deepStrictEqual(pins.computers, ['', 'equiet'], 'the pin is a copy of the offer');
  // A chat of an older page has an envId and no list: it follows no default, so it is not pinned (also not one an
  // older page pinned to Default, envId '').
  assert.strictEqual(pinOf(copy(OLD), ['equiet']), null);
  assert.strictEqual(pinOf({ id: 'k3', envId: '' }, ['']), null);
  // So when an older page moves it later (it writes envId only), the chat moves: the computer it left is not kept on.
  const moved = { id: 'k4', envId: 'eopen', messages: [] }, p = pinOf(moved, offerOf(computersOf(moved, ''), () => true));
  if (p) Object.assign(moved, p);
  moved.envId = 'equiet';
  assert.deepStrictEqual(computersOf(moved, ''), ['equiet']);
  // A chat that has a list, also an empty one, is never pinned again.
  assert.strictEqual(pinOf(copy(NEW), ['artex']), null);
  assert.strictEqual(pinOf({ computers: [], envId: 'equiet' }, ['equiet']), null);
  // Nothing offered, or no chat: nothing to write.
  assert.strictEqual(pinOf({ id: 'n' }, []), null);
  assert.strictEqual(pinOf({ id: 'n' }, undefined), null);
  assert.strictEqual(pinOf(null, ['']), null);
});

test('usedIn lists the computers of the steps in the order of first use', async () => {
  const { usedIn } = await load();
  assert.deepStrictEqual(usedIn(copy(NEW)), ['', 'equiet']);
  const chat = { id: 'u', messages: [
    user('one'),
    reply([cmd('equiet'), { t: 'route', label: 'Masking private values', reason: '' }, cmd(''), cmd('equiet')]),
    user('two'),
    reply([cmd(), cmd('artex'), { t: 'web', computer: 'other' }, cmd(5), cmd(null), cmd('')]),   // a step of an older page has no computer
    reply(null),
    reply([cmd('q#2')]),
  ] };
  assert.deepStrictEqual(usedIn(chat), ['equiet', '', 'artex', 'q#2']);
  assert.deepStrictEqual(usedIn(copy(OLD)), [], 'an older page wrote no computer on its steps');
  assert.deepStrictEqual(usedIn({ id: 'e', messages: [] }), []);
  assert.deepStrictEqual(usedIn({ id: 'e' }), []);
  assert.deepStrictEqual(usedIn(null), []);
  assert.deepStrictEqual(usedIn({ messages: [null, { role: 'assistant', steps: 'x' }, { role: 'assistant', steps: [null, cmd('a')] }] }), ['a']);
});

test('envKey takes the slot off', async () => {
  const { envKey } = await load();
  assert.strictEqual(envKey('equiet#2'), 'equiet');
  assert.strictEqual(envKey('equiet'), 'equiet');
  assert.strictEqual(envKey(''), '');
  assert.strictEqual(envKey('#2'), '', 'a second Default');
  assert.strictEqual(envKey('artex#2#3'), 'artex');
});

test('reachesMore: none, limited and open, and two limited ones by their hosts and registries', async () => {
  const { reachesMore } = await load();
  const none = { net: 'none' }, limited = { net: 'limited', hosts: ['api.example.com'], registries: false }, open = { net: 'open' };
  const order = [none, limited, open];
  for (const [i, b] of order.entries()) for (const [j, a] of order.entries())
    assert.strictEqual(reachesMore(b, a), i > j, `${b.net} than ${a.net}`);
  assert.strictEqual(reachesMore({ net: 'limited', hosts: [], registries: false }, none), true, 'limited is more than none, by its kind');
  // An environment without a network setting has none (as the page and the server read it).
  assert.strictEqual(reachesMore({}, none), false);
  assert.strictEqual(reachesMore(none, {}), false);
  assert.strictEqual(reachesMore(limited, {}), true);
  assert.strictEqual(reachesMore(open, { hosts: ['x.org'], registries: true }), true);
  // Hosts and registries count only for limited: open reaches everything, none nothing.
  assert.strictEqual(reachesMore({ net: 'none', registries: true, hosts: ['x.org'] }, none), false);
  assert.strictEqual(reachesMore({ net: 'open' }, { net: 'open', registries: true }), false);

  const lim = (hosts, registries = false) => ({ net: 'limited', hosts, registries });
  // Two limited ones: b reaches more when it allows a host, or the package registries, that a does not.
  assert.strictEqual(reachesMore(lim(['api.example.com']), lim(['api.example.com'])), false);
  assert.strictEqual(reachesMore(lim(['api.example.com', 'files.example.org']), lim(['api.example.com'])), true);
  assert.strictEqual(reachesMore(lim(['api.example.com']), lim(['api.example.com', 'files.example.org'])), false);
  assert.strictEqual(reachesMore(lim([]), lim(['api.example.com'])), false);
  assert.strictEqual(reachesMore(lim([], true), lim(['api.example.com'])), true, 'the registries');
  assert.strictEqual(reachesMore(lim(['api.example.com'], true), lim(['api.example.com'], true)), false);
  assert.strictEqual(reachesMore(lim(['api.example.com']), lim([], true)), true, 'a host besides the registries');
  assert.strictEqual(reachesMore(lim([], false), lim([], true)), false);
  assert.strictEqual(reachesMore({ net: 'limited' }, { net: 'limited' }), false, 'no lists at all');
  // A host written another way is the same host.
  assert.strictEqual(reachesMore(lim(['API.Example.com']), lim(['api.example.com'])), false);
  assert.strictEqual(reachesMore(lim(['https://api.example.com/v1', 'api.example.com.']), lim([' api.example.com '])), false);
  // "*.example.com" allows every name under example.com, not example.com itself (runner/lib/hosts.js).
  assert.strictEqual(reachesMore(lim(['api.example.com', '*.api.example.com', '*.example.com']), lim(['*.example.com'])), false);
  assert.strictEqual(reachesMore(lim(['example.com']), lim(['*.example.com'])), true);
  assert.strictEqual(reachesMore(lim(['*.example.com']), lim(['api.example.com'])), true);
  assert.strictEqual(reachesMore(lim(['*.example.com']), lim(['example.com'])), true);
  assert.strictEqual(reachesMore(lim(['badexample.com']), lim(['*.example.com'])), true);
  // A port: without one a host allows 443 and 80, with one only that port.
  assert.strictEqual(reachesMore(lim(['example.com:8443']), lim(['example.com'])), true);
  assert.strictEqual(reachesMore(lim(['example.com']), lim(['example.com:8443'])), true);
  assert.strictEqual(reachesMore(lim(['example.com']), lim(['example.com:443'])), true, 'port 80 too');
  assert.strictEqual(reachesMore(lim(['example.com:443', 'example.com:80']), lim(['example.com'])), false);
  assert.strictEqual(reachesMore(lim(['example.com']), lim(['example.com:443', 'example.com:80'])), false, 'both ports, from two lines');
  assert.strictEqual(reachesMore(lim(['x.example.com:8443']), lim(['*.example.com:8443'])), false);
  assert.strictEqual(reachesMore(lim(['x.example.com:8443']), lim(['*.example.com'])), true);
  // What is not a host on a's list allows nothing there.
  assert.strictEqual(reachesMore(lim(['api.example.com']), lim([5, null, '', '*.'])), true);
  // An entry that is not a string is read as the runner reads it (runner/lib/hosts.js parseRule: as its text), so
  // ['evil.example.net'] on b's list lets b reach evil.example.net.
  assert.strictEqual(reachesMore(lim([['evil.example.net']]), lim(['api.example.com'])), true);
  assert.strictEqual(reachesMore(lim([['api.example.com']]), lim(['api.example.com'])), false);
});

// A paired device (design device-control §3.9): its key is its device id, 'pd-' and 16 of [0-9a-z], which no
// environment id can be (uid() and the runner's ENV_ID give no '-' after two letters like that, and no environment is
// called so). It is one more computer of a chat, switched and kept as environments are.
const DEV = 'pd-k3m9q2x7v1c8a4tz', DEV2 = 'pd-2222222222222222', DEV3 = 'pd-3333333333333333', DEV4 = 'pd-4444444444444444', DEV5 = 'pd-5555555555555555';

test('a device key is its own kind and keeps its # free', async () => {
  const { kindOf, envKey, computersOf, switched, usedIn } = await load();
  assert.strictEqual(kindOf(DEV), 'device');
  for (const k of ['', 'equiet', 'artex', 'e1a2b3c4', 'pd-k3m9q2x7v1c8a4t', 'pd-K3M9Q2X7V1C8A4TZ', 'pd-k3m9q2x7v1c8a4tzz', `${DEV}#2`, 'equiet#2', ' ' + DEV, null, undefined, 7, {}])
    assert.strictEqual(kindOf(k), 'sandbox', `${JSON.stringify(k)} is no device`);
  // No slot: a device is one computer, so its key is whole, and envKey (the environment of a sandbox) leaves it so.
  assert.strictEqual(envKey(DEV), DEV);
  assert.ok(!DEV.includes('#'));
  // Switched on, it goes last and is the main one, as an environment would; envId follows it for older pages.
  const chat = { id: 'k9', computers: ['', 'equiet'], envId: 'equiet', messages: [] };
  const now = switched(chat, DEV, true, '', 5);
  assert.deepStrictEqual(now.computers, ['', 'equiet', DEV]);
  assert.strictEqual(now.envId, DEV);
  assert.deepStrictEqual(now.computersAt, { [DEV]: 5 });
  assert.deepStrictEqual(computersOf({ ...chat, ...now }), ['', 'equiet', DEV]);
  assert.deepStrictEqual(switched({ ...chat, ...now }, DEV, false, '', 6).computers, ['', 'equiet']);
  // Its steps name it as any computer's do.
  assert.deepStrictEqual(usedIn({ messages: [reply([cmd(DEV, { computerName: 'Laptop' }), cmd('')])] }), [DEV, '']);
});

test('the offer counts sandboxes against the server\'s limit and devices against 3', async () => {
  const { offerOf } = await load();
  const all = () => true;
  // Two sandboxes and three devices on a server that keeps 2 sandboxes per person: all five, in the order switched on.
  assert.deepStrictEqual(offerOf(['', 'equiet', DEV, DEV2, DEV3], all, 2), ['', 'equiet', DEV, DEV2, DEV3]);
  // One sandbox per person: the last sandbox, and every device; the main one stays the main one.
  assert.deepStrictEqual(offerOf(['', DEV, 'equiet', DEV2], all, 1), [DEV, 'equiet', DEV2]);
  // More than 3 devices (switched on by a page that knew no limit): the last three, whatever the server's limit says.
  assert.deepStrictEqual(offerOf([DEV, DEV2, '', DEV3, DEV4, DEV5], all, 12), ['', DEV3, DEV4, DEV5]);
  assert.deepStrictEqual(offerOf([DEV, DEV2, DEV3], all, 3, 2), [DEV2, DEV3], 'the number of devices can be handed in');
  // A device that cannot run (unpaired, or its key answers twice) is left out as a deleted environment is; with none
  // left, the main one alone, so that the model and the person get its refusal.
  const paired = k => k !== DEV2;
  assert.deepStrictEqual(offerOf(['', DEV2, DEV], paired, 3), ['', DEV]);
  assert.deepStrictEqual(offerOf([DEV2], paired, 3), [DEV2]);
  assert.deepStrictEqual(offerOf(['', DEV], () => false, 3), [''], 'Default is always there; a device only when it can run');
  // Sandboxes alone are offered exactly as before.
  assert.deepStrictEqual(offerOf(['', 'ea', 'eb', 'ec'], all, 3), ['ea', 'eb', 'ec']);
  assert.deepStrictEqual(offerOf(['', 'ea', 'eb', 'ec'], all), ['ea', 'eb', 'ec']);
});

/* ---- reach with a paired device (design device-control §2.6, build step P3b) ---- */
// A device is the person's own computer or phone: their files, their programs and their network. So it ranks above an
// open sandbox in the reach rule, and what was read from it must not go out through a computer that has a network.

test('a device reaches more than open', async () => {
  const { reachesMore, factsOf } = await load();
  const device = { net: 'device' }, none = { net: 'none' }, limited = { net: 'limited', hosts: ['api.example.com'], registries: true }, open = { net: 'open' };
  for (const a of [none, limited, open, {}, null]) {
    assert.strictEqual(reachesMore(device, a), true, `a device reaches more than ${JSON.stringify(a)}`);
    assert.strictEqual(reachesMore(a || {}, device), false, `${JSON.stringify(a)} does not reach more than a device`);
  }
  assert.strictEqual(reachesMore(device, device), false, 'one device does not reach more than another: carriesOut asks there');
  // The facts of a device key are those of a device, and what an open sandbox is stays what it was.
  assert.deepStrictEqual(factsOf(DEV, () => null, 'open'), { net: 'device' });
  assert.strictEqual(reachesMore(factsOf(DEV, () => null, 'open'), factsOf('', () => null, 'open')), true);
  assert.strictEqual(reachesMore(open, none), true);
  assert.strictEqual(reachesMore(open, limited), true);
});

test('carriesOut: after a device, a networked sandbox or another device asks; a sandbox without network does not', async () => {
  const { carriesOut } = await load();
  const device = { net: 'device' }, none = { net: 'none' }, limited = { net: 'limited', hosts: [], registries: false }, open = { net: 'open' };
  assert.strictEqual(carriesOut(open, device), true, 'an open sandbox could send it out');
  assert.strictEqual(carriesOut(limited, device), true, 'a limited network reaches something, so it could too');
  assert.strictEqual(carriesOut(device, device), true, 'another device has the person\'s network');
  assert.strictEqual(carriesOut(none, device), false, 'a sandbox without network cannot send it anywhere');
  assert.strictEqual(carriesOut({}, device), false, 'without a net it is none, as the page and the server read it');
  // Only what was read from a device is carried out: the output of a sandbox is the reach rule's (reachesMore).
  for (const a of [none, limited, open, {}, null]) for (const b of [none, limited, open, device]) assert.strictEqual(carriesOut(b, a), false, `${JSON.stringify(b)} after ${JSON.stringify(a)}`);
  assert.strictEqual(carriesOut(null, device), false, 'a computer that is gone runs nothing');
});

test('seenBefore: the computers whose output earlier replies read, from the stored steps', async () => {
  const { seenBefore, UNNAMED } = await load();
  const out = (computer, extra) => cmd(computer, { output: 'it printed this\n', ...extra });
  const one = reply([out('equiet'), { t: 'route', label: 'Masking private values', reason: '' }, out(DEV, { computerName: 'Laptop' })]);
  const two = reply([cmd(''), out('', { error: 'The setup script of this environment stopped with exit code 2' }), out(DEV2, { exit: null })]);
  const now = reply([out('artex')], { pending: true });
  const chat = { id: 's', messages: [user('one'), one, user('two'), two, user('three'), now] };
  // The replies before this one, in the order of first use; a step that came back is one with an output (a setup that
  // failed gave its log), which a refusal, a skip or a stop never has.
  assert.deepStrictEqual(seenBefore(chat, now), ['equiet', DEV, '', DEV2]);
  assert.deepStrictEqual(seenBefore(chat, two), ['equiet', DEV]);
  assert.deepStrictEqual(seenBefore(chat, one), []);
  assert.deepStrictEqual(seenBefore(chat), ['equiet', DEV, '', DEV2, 'artex'], 'without a reply: every reply of the chat');
  assert.deepStrictEqual(seenBefore(chat, { role: 'assistant' }), ['equiet', DEV, '', DEV2, 'artex'], 'a reply not in the chat: all of it');
  const gone = reply([cmd(DEV, { error: 'You did not allow it on the device', label: 'Not allowed on “Laptop”' }), cmd('equiet', { skipped: true }), cmd('', { stopped: true, done: true })]);
  assert.deepStrictEqual(seenBefore({ messages: [user('x'), gone, user('y'), now] }, now), [], 'nothing came back');
  // A reply with one computer named none on its steps (and an older page named none at all): a sandbox that cannot be
  // named, as no device ever runs a command without its name on the step.
  assert.ok(UNNAMED && !UNNAMED.startsWith('pd-'));
  assert.deepStrictEqual(seenBefore({ messages: [user('x'), reply([out(undefined), out(undefined)]), user('y'), now] }, now), [UNNAMED]);
  assert.deepStrictEqual(seenBefore(copy(OLD)), [], 'an older page kept no output');
  assert.deepStrictEqual(seenBefore({ messages: [reply([{ t: 'screen', computer: DEV, done: true }, { t: 'screen', computer: DEV2, error: 'Not allowed', done: true }])] }), [DEV], 'what a screenshot showed');
  for (const junk of [null, {}, { messages: 'x' }, { messages: [null, { role: 'assistant', steps: 'x' }, { steps: [null, 5] }] }]) assert.deepStrictEqual(seenBefore(junk), []);
});

test('a device key never reads as the Default sandbox in askReach or riskOf', async () => {
  const { factsOf, reachesMore, carriesOut } = await load();
  // askReach reads what a computer reaches with factsOf: the device branch comes first, so a device key, which is no
  // environment (envOf finds none), never falls back to the network of Default.
  const envs = { equiet: { id: 'equiet', net: 'none' } }, envOf = k => envs[k] || null;
  for (const net of ['open', 'none']) assert.deepStrictEqual(factsOf(DEV, envOf, net), { net: 'device' }, `with Default ${net}`);
  assert.deepStrictEqual(factsOf('', envOf, 'open'), { net: 'open' });
  assert.deepStrictEqual(factsOf('#2', envOf, 'none'), { net: 'none' }, 'a second Default has Default\'s network');
  assert.deepStrictEqual(factsOf('equiet', envOf, 'open'), envs.equiet);
  assert.strictEqual(factsOf('egone', envOf, 'open'), null, 'an environment that is gone reads as nothing, not as Default');
  // A page that names no release of the client reads a device key as an environment that is gone, never as Default.
  assert.strictEqual(factsOf(DEV, envOf, 'open', false), null);
  // So a command on Default after a device's output asks (it could send it out), and one on the device after Default's
  // asks too (what came from there could act there); Default does not reach "as far" as a device it would be read as.
  assert.strictEqual(carriesOut(factsOf('', envOf, 'open'), factsOf(DEV, envOf, 'open')), true);
  assert.strictEqual(reachesMore(factsOf(DEV, envOf, 'none'), factsOf('', envOf, 'open')), true);
  assert.strictEqual(reachesMore(factsOf('', envOf, 'open'), factsOf(DEV, envOf, 'open')), false);
  // The page itself (sandbox/tool.js): askReach takes its facts from factsOf, with no Default to fall back on, and a
  // command on a device is read by the device risk list (paired/risk.js), never by riskOf, which reads a sandbox's network
  // and takes a key that is no environment for Default.
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'web', 'app', 'sandbox', 'tool.js'), 'utf8');
  const body = name => { const at = src.indexOf(`function ${name}(`); assert.ok(at >= 0, name); const end = src.indexOf('\n}\n', at); return src.slice(at, end); };
  assert.match(body('askReach'), /\bfactsOf\(/);
  assert.doesNotMatch(body('askReach'), /envNet\(null\)\s*}/, 'no fall back on Default');
  assert.doesNotMatch(body('onDevice'), /\briskOf\(/);
  assert.match(body('onDevice'), /\bdeviceRiskOf\(/);
});

test('screenOf picks the main computer when it is a device with a screen, else the last device switched on', async () => {
  const { screenOf } = await load();
  const seeing = new Set([DEV, DEV2]), facts = k => (k.startsWith('pd-') ? { net: 'device', screen: seeing.has(k) } : { net: 'open' });
  // The main computer is the last one switched on: a device with a screen there is the one.
  assert.strictEqual(screenOf(['', DEV, DEV2], facts), DEV2);
  assert.strictEqual(screenOf([DEV2, '', DEV], facts), DEV);
  // The main one is a sandbox, or a device whose screen and input are off: the last device switched on that has a screen.
  assert.strictEqual(screenOf([DEV, DEV2, ''], facts), DEV2);
  assert.strictEqual(screenOf([DEV, DEV3], facts), DEV, 'DEV3 reports neither screen nor input');
  assert.strictEqual(screenOf([DEV3, ''], facts), null, 'no device shows its screen');
  assert.strictEqual(screenOf(['', 'equiet'], facts), null, 'sandboxes have no screen to offer');
  assert.strictEqual(screenOf([], facts), null);
  assert.strictEqual(screenOf(null, facts), null);
  // Facts that say a sandbox has a screen do not make it one: only a device is offered.
  assert.strictEqual(screenOf(['equiet'], () => ({ net: 'open', screen: true })), null);
});

test('carriesOut: a workspace that all chats of an environment share carries it to them, also without a network', async () => {
  const { carriesOut, factsOf } = await load();
  // What the model copies there can be read by every other chat of that environment, which has no step of the device
  // and may have connectors and web search: so a command there after the chat read from a device asks first.
  const device = { net: 'device' }, shared = { id: 'eteam', net: 'none', scope: 'shared' }, own = { id: 'equiet', net: 'none', scope: 'chat', storage: 'disk' };
  assert.strictEqual(carriesOut(shared, device), true, 'a shared workspace without a network');
  assert.strictEqual(carriesOut({ ...shared, net: 'open' }, device), true);
  assert.strictEqual(carriesOut(own, device), false, 'a sandbox of this chat alone, kept on disk, reaches no other chat');
  assert.strictEqual(carriesOut(shared, { net: 'open' }), false, 'the output of a sandbox stays the reach rule\'s');
  assert.strictEqual(carriesOut(shared, null), false);
  // The facts askReach reads are the environment as stored, scope included.
  const envOf = k => ({ eteam: shared, equiet: own })[k] || null;
  assert.strictEqual(carriesOut(factsOf('eteam', envOf, 'open'), factsOf(DEV, envOf, 'open')), true);
  assert.strictEqual(carriesOut(factsOf('equiet', envOf, 'open'), factsOf(DEV, envOf, 'open')), false);
});
