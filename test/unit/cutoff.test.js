'use strict';
// A reply that did not get to its end (web/app/chat/cutoff.js), checked without a browser: why it stopped, and whether
// Continue may ask the model to go on with it. Continue stands under the last reply of a chat only, once it is written,
// when it holds words to go on from and was not the reply to a step of a work plan (the plan has its own Continue).
//   node --test test/unit/cutoff.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'chat', 'cutoff.js');
const load = () => import(pathToFileURL(FILE));
const q = (text, more = {}) => ({ role: 'user', content: [{ type: 'text', text }], ...more });
const r = (text, more = {}) => ({ role: 'assistant', content: [{ type: 'text', text }], provider: 'anthropic', model: 'claude-sonnet-5', ...more });

test('the words of the question Continue asks', async () => {
  const { CONTINUE_TEXT } = await load();
  assert.equal(CONTINUE_TEXT, 'Continue your reply from exactly where it stopped. Do not repeat what you already wrote.');
});

test('it loads in Node, and reads a message only through core/message.js', async () => {
  const src = fs.readFileSync(FILE, 'utf8');
  const imports = [...src.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map(m => m[1]);
  assert.deepEqual(imports, ['../core/message.js']);
  await load();
});

test('why a reply stopped before its end', async () => {
  const { cutOffOf } = await load();
  assert.equal(cutOffOf(r('Half', { stopped: true })), 'stopped');
  assert.equal(cutOffOf(r('Half', { unfinished: true })), 'closed', 'the page was closed or loaded again while it was written');
  assert.equal(cutOffOf(r('Half', { unfinished: true, pending: true })), null, 'still being written here');
  assert.equal(cutOffOf(r('Long', { stopReason: 'max_tokens' })), 'length');
  assert.equal(cutOffOf(r('Paused', { stopReason: 'pause_turn' })), 'pause');
  assert.equal(cutOffOf(r('Part', { error: 'The connection dropped.' })), 'error');
  assert.equal(cutOffOf(r('Whole.', { stopReason: 'end_turn' })), null);
  assert.equal(cutOffOf(r('Whole.')), null);
  assert.equal(cutOffOf(r('No.', { stopReason: 'refusal' })), null, 'a refusal is no reply to go on with');
  // Stopped comes first: a reply stopped while a busy service was waited for is a stopped one.
  assert.equal(cutOffOf(r('Half', { stopped: true, error: 'x', stopReason: 'max_tokens' })), 'stopped');
  assert.equal(cutOffOf(null), null);
});

test('Continue stands under the last reply only, when it has words and was cut off', async () => {
  const { canContinue } = await load();
  const chat = messages => ({ id: 'c1', messages });
  // A stopped reply with text, last in its chat: yes.
  assert.equal(canContinue(chat([q('Tell me'), r('Once upon', { stopped: true })]), 1), true);
  assert.equal(canContinue(chat([q('Tell me'), r('Once upon', { unfinished: true })]), 1), true);
  assert.equal(canContinue(chat([q('Tell me'), r('Once upon', { stopReason: 'max_tokens' })]), 1), true);
  assert.equal(canContinue(chat([q('Tell me'), r('Once upon', { stopReason: 'pause_turn' })]), 1), true);
  assert.equal(canContinue(chat([q('Tell me'), r('Once upon', { error: 'Lost.' })]), 1), true);
  // Not the last message: no.
  assert.equal(canContinue(chat([q('Tell me'), r('Once upon', { stopped: true }), q('Never mind')]), 1), false);
  assert.equal(canContinue(chat([q('Tell me'), r('Once upon', { stopped: true }), q('Again'), r('Fine.')]), 1), false);
  // Still being written: no.
  assert.equal(canContinue(chat([q('Tell me'), r('Once upon', { pending: true, unfinished: true })]), 1), false);
  // Stopped before its first word (or only thinking, or only white space): nothing to go on from.
  assert.equal(canContinue(chat([q('Tell me'), r('', { stopped: true })]), 1), false);
  assert.equal(canContinue(chat([q('Tell me'), r('  \n ', { stopped: true })]), 1), false);
  assert.equal(canContinue(chat([q('Tell me'), r('<think>Hm</think>', { stopped: true })]), 1), false);
  // The reply to a step of a work plan goes on with the plan's own Continue.
  assert.equal(canContinue(chat([q('Step 1 of 2: Look', { planStep: 1 }), r('Looking', { stopped: true })]), 1), false);
  // A whole reply, a refusal, a question: no.
  assert.equal(canContinue(chat([q('Tell me'), r('The end.', { stopReason: 'end_turn' })]), 1), false);
  assert.equal(canContinue(chat([q('Tell me'), r('No.', { stopReason: 'refusal' })]), 1), false);
  assert.equal(canContinue(chat([q('Tell me')]), 0), false);
  // A continuation that was cut off in turn can be continued again.
  const cont = { role: 'user', cont: true, content: [{ type: 'text', text: 'Continue your reply from exactly where it stopped. Do not repeat what you already wrote.' }] };
  assert.equal(canContinue(chat([q('Tell me'), r('Once upon', { stopped: true }), cont, r('a time', { stopped: true })]), 3), true);
  assert.equal(canContinue(chat([]), 0), false);
  assert.equal(canContinue(null, 0), false);
});
