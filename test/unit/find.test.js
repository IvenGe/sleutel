'use strict';
// Finding chats (web/app/ui/find.js): matching, ranking, marking and labels, checked without a browser.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'ui', 'find.js')));
const chat = (id, title, updatedAt, texts = [], extra = {}) => ({ id, title, updatedAt, messages: texts.map((t, i) => ({ role: i % 2 ? 'assistant' : 'user', text: t })), ...extra });
const textOf = m => m.text;
const ids = found => found.list.map(c => c.id);

test('fold: lower case, no accents, and never anything but a string', async () => {
  const { fold } = await load();
  assert.strictEqual(fold('Café CRÈME'), 'cafe creme');
  assert.strictEqual(fold('Árvíztűrő'), 'arvizturo');
  assert.strictEqual(fold(null), '');
  assert.strictEqual(fold(undefined), '');
  assert.strictEqual(fold(42), '42');
});

test('markHtml: marks every word that was looked for, whatever its case or accents, and escapes the rest', async () => {
  const { markHtml } = await load();
  assert.strictEqual(markHtml('The Café is a cafe', ['cafe']), 'The <mark>Café</mark> is a <mark>cafe</mark>');
  assert.strictEqual(markHtml('a <b> & "c"', ['b']), 'a &lt;<mark>b</mark>&gt; &amp; &quot;c&quot;');
  assert.strictEqual(markHtml('nothing here', ['zzz']), 'nothing here');
  assert.strictEqual(markHtml('abc', ['', 'b']), 'a<mark>b</mark>c', 'an empty word marks nothing');
  assert.strictEqual(markHtml('', ['a']), '');
});

test('markHtml: where two words overlap, the one that starts first is marked', async () => {
  const { markHtml } = await load();
  assert.strictEqual(markHtml('abcdef', ['abc', 'bcd']), '<mark>abc</mark>def');
  assert.strictEqual(markHtml('abcdef', ['cd', 'ab']), '<mark>ab</mark><mark>cd</mark>ef');
});

test('markHtml: no more than forty marks', async () => {
  const { markHtml } = await load();
  assert.strictEqual((markHtml('a '.repeat(60), ['a']).match(/<mark>/g) || []).length, 40);
});

test('a Greek word that ends in ς is found and marked, also when it is written in capitals', async () => {
  const { fold, markHtml, findChats } = await load();
  assert.strictEqual(fold('ΟΔΟΣ'), fold('οδος'), 'a word-final sigma folds as every other sigma');
  assert.strictEqual(markHtml('ΟΔΟΣ ΚΑΙ ΣΟΦΙΑ', [fold('οδος')]), '<mark>ΟΔΟΣ</mark> ΚΑΙ ΣΟΦΙΑ');
  assert.strictEqual(markHtml('η οδός', [fold('ΟΔΟΣ')]), 'η <mark>οδός</mark>');
  const found = findChats([chat('g', 'Athens', 1, ['ΟΔΟΣ ΚΑΙ ΣΟΦΙΑ'])], 'οδος', textOf);
  assert.deepStrictEqual([ids(found), found.snips.get('g')], [['g'], '<mark>ΟΔΟΣ</mark> ΚΑΙ ΣΟΦΙΑ']);
});

test('parseQuery: words to find, and labels written as #label', async () => {
  const { parseQuery } = await load();
  assert.deepStrictEqual(parseQuery('  Nginx  #Work  setup '), { tags: ['work'], terms: ['nginx', 'setup'] });
  assert.deepStrictEqual(parseQuery('#'), { tags: [], terms: [] }, 'a lone # is neither');
  assert.deepStrictEqual(parseQuery(''), { tags: [], terms: [] });
  assert.deepStrictEqual(parseQuery(null), { tags: [], terms: [] });
  assert.deepStrictEqual(parseQuery('#Café CAFÉ'), { tags: ['cafe'], terms: ['cafe'] });
});

test('findChats: without words, every chat, the one changed last first, and the list given is left as it was', async () => {
  const { findChats } = await load();
  const list = [chat('a', 'One', 10), chat('b', 'Two', 30), chat('c', 'Three', 20)];
  const found = findChats(list, '   ', textOf);
  assert.deepStrictEqual(ids(found), ['b', 'c', 'a']);
  assert.deepStrictEqual([found.terms, found.tags, found.snips.size], [[], [], 0]);
  assert.deepStrictEqual(list.map(c => c.id), ['a', 'b', 'c']);
});

test('findChats: #label keeps the chats that have a label starting with it; several must all be there', async () => {
  const { findChats } = await load();
  const list = [chat('a', 'One', 10, [], { labels: ['work', 'servers'] }), chat('b', 'Two', 30, [], { labels: ['Workshop'] }), chat('c', 'Three', 20)];
  assert.deepStrictEqual(ids(findChats(list, '#wor', textOf)), ['b', 'a']);
  assert.deepStrictEqual(ids(findChats(list, '#wor #ser', textOf)), ['a']);
  assert.deepStrictEqual(ids(findChats(list, '#none', textOf)), []);
  assert.deepStrictEqual(findChats(list, '#wor', textOf).tags, ['wor']);
});

test('findChats: every word has to be in the title or in a message', async () => {
  const { findChats } = await load();
  const list = [chat('a', 'Server setup', 10, ['How do I set up nginx?', 'Edit the server block.']), chat('b', 'Holiday', 20, ['nginx is not a beach'])];
  assert.deepStrictEqual(ids(findChats(list, 'nginx', textOf)), ['b', 'a'], 'as often in both: the newer first');
  assert.deepStrictEqual(ids(findChats(list, 'nginx server', textOf)), ['a']);
  assert.deepStrictEqual(ids(findChats(list, 'nginx zzz', textOf)), []);
  assert.deepStrictEqual(ids(findChats(list, 'NGINX #nolabel', textOf)), []);
});

test('findChats: all words in the title goes first, then the chat that says the words most often', async () => {
  const { findChats } = await load();
  const list = [
    chat('often', 'Notes', 30, ['bridge bridge bridge', 'a bridge again']),
    chat('title', 'The bridge', 10, []),
    chat('once', 'Other', 20, ['one bridge']),
  ];
  assert.deepStrictEqual(ids(findChats(list, 'bridge', textOf)), ['title', 'often', 'once']);
});

test('findChats: the snippet is the first message with a word the title lacks, cut around the word and marked', async () => {
  const { findChats } = await load();
  const long = 'x'.repeat(60) + ' the nginx   server ' + 'y'.repeat(200);
  const found = findChats([chat('a', 'Server', 10, ['server only', long]), chat('b', 'nginx server', 5, [])], 'server nginx', textOf);
  assert.deepStrictEqual(ids(found), ['b', 'a']);
  assert.strictEqual(found.snips.has('b'), false, 'a chat found by its title alone has no snippet');
  const snip = found.snips.get('a');
  assert.ok(snip.startsWith('…') && snip.endsWith('…'), snip);
  assert.match(snip, /^…x{27} the <mark>nginx<\/mark> <mark>server<\/mark> y+…$/, 'from forty characters before the first word typed, runs of white space as one space');
  // The words are all in the title: the snippet then shows the first word in the first message that has it.
  const again = findChats([chat('a', 'Server', 10, ['hello', 'my <server> & more'])], 'server', textOf);
  assert.strictEqual(again.snips.get('a'), 'my &lt;<mark>server</mark>&gt; &amp; more');
});

test('findChats: the text of a message is what textOf gives', async () => {
  const { findChats } = await load();
  const list = [chat('a', 'One', 10, ['secret thought', 'answer'])];
  assert.deepStrictEqual(ids(findChats(list, 'secret', textOf)), ['a']);
  assert.deepStrictEqual(ids(findChats(list, 'secret', m => m.role === 'user' ? '' : m.text)), []);
});

test('groupChats: pinned chats first, then the others, and archived chats only when they are asked for', async () => {
  const { groupChats } = await load();
  const a = chat('a', 'A', 1, [], { pinned: true }), b = chat('b', 'B', 2), c = chat('c', 'C', 3, [], { archived: true }), d = chat('d', 'D', 4, [], { labels: ['work'] });
  const names = r => r.groups.map(([name, items]) => [name, items.map(x => x.id)]);
  const plain = groupChats([d, c, b, a], { searching: false, labelFilter: null, showArchived: false, inProject: null });
  assert.deepStrictEqual(names(plain), [['Pinned', ['a']], ['Chats', ['d', 'b']]]);
  assert.deepStrictEqual([plain.list.map(x => x.id), plain.archived.map(x => x.id)], [['d', 'b', 'a'], ['c']]);
  assert.deepStrictEqual(names(groupChats([d, c, b, a], { searching: false, labelFilter: null, showArchived: true, inProject: null })), [['Pinned', ['a']], ['Chats', ['d', 'b']], ['Archived', ['c']]]);
  assert.deepStrictEqual(names(groupChats([d, c, b], { searching: false, labelFilter: null, showArchived: false, inProject: { name: 'Trip' } })), [['Chats in Trip', ['d', 'b']]], 'a group without chats has no heading');
  assert.deepStrictEqual(names(groupChats([d, c, b, a], { searching: false, labelFilter: 'work', showArchived: true, inProject: null })), [['#work', ['d']]]);
  assert.deepStrictEqual(names(groupChats([], { searching: false, labelFilter: null, showArchived: true, inProject: null })), []);
});

test('groupChats: a search gives one group with a count, archived chats among the others', async () => {
  const { groupChats } = await load();
  const a = chat('a', 'A', 1, [], { pinned: true }), c = chat('c', 'C', 3, [], { archived: true });
  const r = groupChats([c, a], { searching: true, labelFilter: null, showArchived: false, inProject: { name: 'Trip' } });
  assert.deepStrictEqual(r.groups.map(([name, items]) => [name, items.map(x => x.id)]), [['2 results in Trip', ['c', 'a']]], 'a search in a project says so');
  assert.deepStrictEqual(groupChats([a], { searching: true, labelFilter: null, showArchived: true, inProject: null }).groups[0][0], '1 result');
  assert.deepStrictEqual(groupChats([], { searching: true, labelFilter: null, showArchived: true, inProject: null }).groups, []);
});

test('labelsFrom: what is typed in the Labels box becomes at most twelve tidy labels', async () => {
  const { labelsFrom } = await load();
  assert.deepStrictEqual(labelsFrom(' #Big Ideas; servers,, work , servers'), ['big-ideas', 'servers', 'work']);
  assert.deepStrictEqual(labelsFrom(''), []);
  assert.deepStrictEqual(labelsFrom(' , ; ## '), []);
  assert.deepStrictEqual(labelsFrom(Array.from({ length: 20 }, (_, i) => 'l' + i).join(',')).length, 12);
});

test('labelsOf: every label in use, once', async () => {
  const { labelsOf } = await load();
  assert.deepStrictEqual(labelsOf([{ labels: ['b', 'a'] }, {}, { labels: ['a', 'c'] }]), ['b', 'a', 'c']);
  assert.deepStrictEqual(labelsOf([]), []);
});
