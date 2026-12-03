'use strict';
// The notice board (web/app/core/events.js), checked without a browser.
//   node --test test/unit/events.test.js
// The layers below tell what happened here and main.js adds who listens, where the old code called the screen
// directly. So the board has to do what those calls in a row did: tell at once, in the order the listeners were
// added, and let an error of a listener reach the one who told.
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'core', 'events.js');
// The board keeps its listeners in the module itself, so every test loads a copy of its own.
let copies = 0;
const board = () => import(pathToFileURL(FILE).href + '?copy=' + (++copies));
const is = assert.strictEqual, same = assert.deepStrictEqual;

test('what is told reaches everyone who asked to hear it, in the order they asked, with what was told', async () => {
  const { on, emit } = await board(), heard = [];
  on('settings-replaced', (...a) => heard.push(['first', ...a]));
  on('chats-changed', (...a) => heard.push(['another event', ...a]));
  on('settings-replaced', (...a) => heard.push(['second', ...a]));
  on('settings-replaced', (...a) => heard.push(['third', ...a]));
  emit('settings-replaced', 'ok', 1700000000000);
  same(heard, [['first', 'ok', 1700000000000], ['second', 'ok', 1700000000000], ['third', 'ok', 1700000000000]]);
  emit('settings-replaced');
  same(heard.slice(3), [['first'], ['second'], ['third']], 'every time it is told, and without anything when nothing is told along');
});

test('the listeners have been told when emit returns: nothing waits for later', async () => {
  const { on, emit } = await board(), order = [];
  on('model-changed', () => order.push('listener'));
  order.push('before'); const answer = emit('model-changed'); order.push('after');
  same(order, ['before', 'listener', 'after']);
  is(answer, undefined, 'the teller gets nothing back: it does not know who listens');
});

test('what a listener tells in turn is heard before the next listener of the first event', async () => {
  // As with the calls the board replaces: applyTheme(), then ensureModel(), which paints the model and the pills
  // before anything after it runs.
  const { on, emit } = await board(), order = [];
  on('settings-replaced', () => order.push('theme'));
  on('settings-replaced', () => { order.push('model'); emit('model-changed'); });
  on('settings-replaced', () => order.push('after the model'));
  on('model-changed', () => order.push('name on the button'));
  on('model-changed', () => order.push('pills'));
  emit('settings-replaced');
  same(order, ['theme', 'model', 'name on the button', 'pills', 'after the model']);
});

test('told to nobody: nothing happens', async () => {
  const { on, emit } = await board();
  assert.doesNotThrow(() => emit('nobody-listens', 1, 2));
  let n = 0; on('notice', () => { n++; });
  emit('Notice'); emit('notice '); emit('');
  is(n, 0, 'a name is the same name only letter for letter');
});

test('who stops listening is no longer told; the others still are', async () => {
  const { on, emit } = await board(), heard = [];
  const stopA = on('notice', () => heard.push('a')), stopB = on('notice', () => heard.push('b'));
  on('notice', () => heard.push('c'));
  is(typeof stopA, 'function');
  stopB(); emit('notice');
  same(heard, ['a', 'c']);
  stopB(); stopB(); emit('notice');
  same(heard, ['a', 'c', 'a', 'c'], 'stopping again takes nobody else away');
  stopA(); emit('notice');
  same(heard, ['a', 'c', 'a', 'c', 'c']);
});

test('the same function may listen more than once, and is then told as often', async () => {
  const { on, emit } = await board(); let n = 0;
  const count = () => { n++; }, stop = on('chats-changed', count); on('chats-changed', count);
  emit('chats-changed'); is(n, 2);
  stop(); emit('chats-changed'); is(n, 3, 'stopping takes one of the two away');
});

test('who starts or stops listening while something is told changes the next time, not this one', async () => {
  const { on, emit } = await board(), heard = [];
  let stopLast = null;
  on('chats-changed', () => { heard.push('first'); on('chats-changed', () => heard.push('added meanwhile')); stopLast(); });
  stopLast = on('chats-changed', () => heard.push('last'));
  emit('chats-changed');
  same(heard, ['first', 'last'], 'the one that was stopped meanwhile is still told this time, the new one is not');
  heard.length = 0; emit('chats-changed');
  same(heard, ['first', 'added meanwhile']);
});

test('a listener that fails: the error reaches the one who told, and the listeners after it are not told', async () => {
  // The same as with calls in a row: when the first throws, the second never runs and the caller sees the error.
  const { on, emit } = await board(), heard = [];
  on('notice', () => heard.push('before'));
  on('notice', () => { throw new Error('the screen is not there'); });
  on('notice', () => heard.push('after'));
  assert.throws(() => emit('notice', 'Saved'), /the screen is not there/);
  same(heard, ['before']);
  on('other', () => heard.push('other')); emit('other');
  same(heard, ['before', 'other'], 'the board itself still works');
});

test('two events with the same listeners do not get in each other\'s way', async () => {
  const { on, emit } = await board(), heard = [];
  const paint = (...a) => heard.push(a.join(' '));
  on('sync-state-changed', paint); const stop = on('notice', paint);
  emit('sync-state-changed', 'ok', 5); emit('notice', 'Saved');
  stop(); emit('notice', 'not heard'); emit('sync-state-changed', 'offline', 5);
  same(heard, ['ok 5', 'Saved', 'offline 5']);
});
