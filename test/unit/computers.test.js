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
  assert.deepStrictEqual(Object.keys(m).sort(), ['MAX_COMPUTERS', 'computersOf', 'envKey', 'mainOf', 'offerOf', 'pinOf', 'reachesMore', 'switched', 'usedIn']);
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
  // An envId that is in the list already is on already: the list stays as it is, its main one too.
  assert.deepStrictEqual(computersOf({ computers: ['', 'equiet'], envId: '' }), ['', 'equiet']);
  assert.strictEqual(mainOf({ computers: ['', 'equiet'], envId: '' }), 'equiet');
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
  const pin = pinOf(fresh, keys);
  assert.deepStrictEqual(pin, { computers: ['equiet'], envId: 'equiet' });
  keys.push('later');
  assert.deepStrictEqual(pin.computers, ['equiet'], 'the pin is a copy of the offer');
  // The default changed while the reply ran: the chat keeps what the reply was offered.
  Object.assign(fresh, pin);
  assert.deepStrictEqual(computersOf(fresh, 'artex'), ['equiet']);
  assert.deepStrictEqual(pinOf({ id: 'd' }, ['', 'equiet']), { computers: ['', 'equiet'], envId: 'equiet' });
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
