'use strict';
// What counts as the id of a chat, a file, a task or a session (lib/ids.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { ID, isId } = require('../../lib/ids');

test('an id is a text of 4 to 64 letters, digits, dashes and underscores', () => {
  for (const id of ['abcd', 'chat-0001', 'A_b-9', 'x'.repeat(64), '1234']) assert.equal(isId(id), true, id);
  for (const id of ['', 'abc', 'x'.repeat(65), 'a.b.c', '../../etc', 'a/b/c', 'chat id', 'chat\u0000id', 'ünïcode', 'abcd\n']) assert.equal(isId(id), false, JSON.stringify(id));
});

test('what is no text is no id, also when it would read as one', () => {
  // The pattern alone reads whatever it gets as text, so these would pass it: 12345 as "12345", the list as "abcd".
  for (const v of [12345, ['abcd'], [1234], { toString: () => 'abcd' }, true, null, undefined, 1234.5]) assert.equal(isId(v), false, JSON.stringify(v));
  assert.equal(ID.test(12345), true); assert.equal(ID.test(['abcd']), true);
});
