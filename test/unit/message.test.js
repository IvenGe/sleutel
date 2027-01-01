'use strict';
// How a message is read (web/app/core/message.js), checked without a browser: also a message from elsewhere whose content
// is no list of blocks, or holds blocks that are not objects, gives its text or '' and stops nothing.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'core', 'message.js')));

test('a message of Sleutel is read as before: its answer, its thinking and the text typed without its files', async () => {
  const { answerOf, reasoningOf, plainText } = await load();
  const m = { role: 'assistant', content: [{ type: 'text', text: '<think>first this</think>The answer' }, { type: 'text', text: ' goes on' }] };
  assert.strictEqual(answerOf(m), 'The answer goes on');
  assert.strictEqual(reasoningOf(m), 'first this');
  assert.strictEqual(reasoningOf({ ...m, reasoning: 'kept apart' }), 'kept apart');
  const q = { role: 'user', content: [{ type: 'text', fileName: 'notes.txt', text: '<file name="notes.txt">x</file>' }, { type: 'image', fileName: 'a.png', source: {} }, { type: 'text', text: 'Read this' }, { type: 'text', text: 'and this' }] };
  assert.strictEqual(plainText(q), 'Read this\nand this');
});

test('content that is no list counts as no blocks, and a block that is not an object is passed over', async () => {
  const { answerOf, reasoningOf, plainText } = await load();
  for (const m of [{ role: 'user', content: 'a string from another tool' }, { role: 'assistant' }, { role: 'user', content: null }, { role: 'user', content: { text: 'x' } }, null, undefined]) {
    assert.strictEqual(answerOf(m), '', JSON.stringify(m));
    assert.strictEqual(reasoningOf(m), '', JSON.stringify(m));
    assert.strictEqual(plainText(m), '', JSON.stringify(m));
  }
  const odd = { role: 'assistant', content: [null, 'a string', 5, [], { type: 'text', text: 'one' }, { type: 'text', text: 7 }, { type: 'text' }, { type: 'text', text: ' two' }] };
  assert.strictEqual(answerOf(odd), 'one two');
  assert.strictEqual(plainText(odd), 'one\n two');
});

// IMPROVE4 note 15 (recent-1): a long text pasted into the message box goes as an attachment of its own ('Pasted
// text.txt', ui/events.js pasted), so plainText leaves it out, as it leaves out every file. pastedText reads the text
// of such a block back (pasted: true, or for a question sent before that key, the name the paste gives and the wrapper of
// every attached text); ownText is what the person wrote: the typed text and the pasted texts. Seen failing before the
// cure: neither function was there.
const wrap = (name, text) => `<file name="${name}">\n${text}\n</file>`;
test('the text of a pasted block is read back, also of a question sent before the block said pasted', async () => {
  const { pastedText } = await load();
  const log = 'line 1 of the log\nline 2: zebracorn\n```\nline 4';
  assert.strictEqual(pastedText({ type: 'text', fileName: 'Pasted text.txt', pasted: true, text: wrap('Pasted text.txt', log) }), log);
  // sent before this package: the name and the wrapper, no key
  assert.strictEqual(pastedText({ type: 'text', fileName: 'Pasted text 2.txt', text: wrap('Pasted text 2.txt', log) }), log);
  // a block of another name says pasted all the same (the key is what counts)
  assert.strictEqual(pastedText({ type: 'text', fileName: 'notes.txt', pasted: true, text: wrap('notes.txt', 'x') }), 'x');
  // an attached file is none
  assert.strictEqual(pastedText({ type: 'text', fileName: 'notes.txt', text: wrap('notes.txt', log) }), null);
  assert.strictEqual(pastedText({ type: 'text', fileName: 'Pasted text 12.txt.bak', text: wrap('Pasted text 12.txt.bak', log) }), null);
  // without the wrapper (a text kept on the Sleutel server stands in the chat as a line of its own), or with another one
  assert.strictEqual(pastedText({ type: 'text', fileName: 'Pasted text.txt', pasted: true, text: log }), null);
  assert.strictEqual(pastedText({ type: 'text', fileName: 'Pasted text.txt', text: '<file name="Pasted text.txt" note="text extracted from the original file">\nx\n</file>' }), null);
  assert.strictEqual(pastedText({ type: 'text', fileName: 'Pasted text.txt', text: wrap('other.txt', 'x') }), null);
  // typed text, a picture, nothing
  for (const b of [{ type: 'text', text: wrap('Pasted text.txt', 'x') }, { type: 'image', fileName: 'Pasted text.txt', source: {} }, { type: 'text', fileName: 'Pasted text.txt', text: 7 }, null, 'text', undefined])
    assert.strictEqual(pastedText(b), null, JSON.stringify(b));
});

test('what the person wrote is the typed text and the texts they pasted, an empty line apart', async () => {
  const { ownText, plainText } = await load();
  const q = { role: 'user', content: [
    { type: 'text', fileName: 'Pasted text.txt', pasted: true, text: wrap('Pasted text.txt', 'first paste') },
    { type: 'text', fileName: 'notes.txt', text: wrap('notes.txt', 'an attached file') },
    { type: 'text', fileName: 'Pasted text 2.txt', text: wrap('Pasted text 2.txt', 'second paste') },
    { type: 'text', text: 'Why does it fail?' }] };
  assert.strictEqual(ownText(q), 'Why does it fail?\n\nfirst paste\n\nsecond paste');
  assert.strictEqual(plainText(q), 'Why does it fail?', 'plainText stays as it was');
  assert.strictEqual(ownText({ role: 'user', content: [q.content[0]] }), 'first paste', 'nothing typed');
  assert.strictEqual(ownText({ role: 'user', content: [{ type: 'text', text: 'only typed' }, q.content[1]] }), 'only typed');
  for (const m of [{ role: 'user', content: 'a string' }, { role: 'user' }, null]) assert.strictEqual(ownText(m), '', JSON.stringify(m));
});
