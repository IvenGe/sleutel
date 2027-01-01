'use strict';
// Finding chats (web/app/ui/find.js): matching, ranking, marking and labels, checked without a browser.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');
// The date groups of the list of chats count calendar days where this runs: in a zone whose clocks change in spring and
// autumn, so that a day of 23 or 25 hours is met (Brussels went to summer time on 29 March 2026).
process.env.TZ = 'Europe/Brussels';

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

/* ---- the folds kept between searches, and the count of a word (PERF-FIND step 2) ---- */

test('foldCache folds a message once while its text stays, and again when it changes', async () => {
  const { foldCache, findChats } = await load();
  const list = [chat('a', 'Garden', 10, ['Tulips in spring', 'Plant them in autumn']), chat('b', 'Kitchen', 20, ['Crème brûlée', 'A blowtorch', 'Sugar'])];
  const cache = foldCache();
  assert.strictEqual(cache.folds, 0);
  assert.deepStrictEqual(ids(findChats(list, 'tulips', textOf, cache)), ['a']);
  assert.strictEqual(cache.folds, 5, 'each message folded once');
  assert.deepStrictEqual(ids(findChats(list, 'creme', textOf, cache)), ['b']);
  findChats(list, 'sugar plant', textOf, cache); findChats(list, '', textOf, cache);
  assert.strictEqual(cache.folds, 5, 'searched again: nothing folded again');
  // Changed in place, as a version switch, Delete message or a merge from another device change a message, and a new one.
  list[1].messages[1].text = 'A kitchen torch';
  list[0].messages.push({ role: 'user', text: 'And roses?' });
  assert.deepStrictEqual(ids(findChats(list, 'torch', textOf, cache)), ['b']);
  assert.strictEqual(cache.folds, 7, 'the message that changed and the new one, nothing else');
  assert.deepStrictEqual(ids(findChats(list, 'blowtorch', textOf, cache)), [], 'the old text is no longer found');
  assert.deepStrictEqual(ids(findChats(list, 'roses', textOf, cache)), ['a']);
  assert.strictEqual(cache.folds, 7);
  // Something that is no object cannot be kept by it: it is folded every time, and found as before.
  const odd = [{ id: 'c', title: 'Odd', updatedAt: 1, messages: ['plain words', null] }], loose = m => (m && typeof m === 'object' ? m.text : String(m ?? ''));
  assert.deepStrictEqual(ids(findChats(odd, 'plain', loose, cache)), ['c']);
  assert.deepStrictEqual(ids(findChats(odd, 'words', loose, cache)), ['c']);
  assert.strictEqual(cache.folds, 11, 'two folds in each search');
  // clear starts anew: every message is folded once more.
  cache.clear();
  findChats(list, 'tulips', textOf, cache); findChats(list, 'tulips', textOf, cache);
  assert.strictEqual(cache.folds, 17);
});

test('findChats gives the same chats, order, snippets and marks with and without the cache', async () => {
  const { foldCache, findChats } = await load();
  const long = 'x'.repeat(60) + ' the nginx   server ' + 'y'.repeat(200);
  const cases = [
    [[chat('g', 'Athens', 1, ['ΟΔΟΣ ΚΑΙ ΣΟΦΙΑ'])], 'οδος'],
    [[chat('a', 'One', 10), chat('b', 'Two', 30), chat('c', 'Three', 20)], '   '],
    [[chat('a', 'One', 10, [], { labels: ['work', 'servers'] }), chat('b', 'Two', 30, [], { labels: ['Workshop'] }), chat('c', 'Three', 20)], '#wor'],
    [[chat('a', 'One', 10, [], { labels: ['work', 'servers'] }), chat('b', 'Two', 30, [], { labels: ['Workshop'] })], '#wor #ser'],
    [[chat('a', 'Server setup', 10, ['How do I set up nginx?', 'Edit the server block.']), chat('b', 'Holiday', 20, ['nginx is not a beach'])], 'nginx'],
    [[chat('a', 'Server setup', 10, ['How do I set up nginx?', 'Edit the server block.']), chat('b', 'Holiday', 20, ['nginx is not a beach'])], 'nginx server'],
    [[chat('a', 'Server setup', 10, ['How do I set up nginx?']), chat('b', 'Holiday', 20, ['nginx is not a beach'])], 'NGINX #nolabel'],
    [[chat('often', 'Notes', 30, ['bridge bridge bridge', 'a bridge again']), chat('title', 'The bridge', 10, []), chat('once', 'Other', 20, ['one bridge'])], 'bridge'],
    [[chat('a', 'Server', 10, ['server only', long]), chat('b', 'nginx server', 5, [])], 'server nginx'],
    [[chat('a', 'Server', 10, ['hello', 'my <server> & more'])], 'server'],
    [[chat('k', 'Seoul', 3, ['서울 여행 계획 for next year']), chat('m', 'Cafe', 4, ['we met Ame\u0301lie at the station'])], '여행'],
    [[chat('k', 'Seoul', 3, ['서울 여행 계획 for next year']), chat('m', 'Cafe', 4, ['we met Ame\u0301lie at the station'])], 'amelie'],
    [[chat('r', 'Recipes', 5, ['the crème brûlée needs a blowtorch'])], 'CREME Brulee'],
  ];
  const view = f => ({ ids: ids(f), terms: f.terms, tags: f.tags, snips: [...f.snips] });
  for (const [list, raw] of cases) {
    const plain = view(findChats(list, raw, textOf)), cache = foldCache();
    assert.deepStrictEqual(view(findChats(list, raw, textOf, cache)), plain, `folded into the cache: ${raw}`);
    assert.deepStrictEqual(view(findChats(list, raw, textOf, cache)), plain, `taken from the cache: ${raw}`);
  }
});

test('scoreOf counts every place of a word as before', async () => {
  // A guard: it passes on the code before the change too. scoreOf is not exported, so the order findChats gives shows
  // its numbers: chats that score the same are given newest first, a higher score goes first whatever the date.
  const { findChats } = await load();
  const order = (list, raw) => ids(findChats(list, raw, textOf));
  const both = (a, b, raw) => [order([a(1), b(2)], raw), order([a(2), b(1)], raw)];
  // 120 times in one text counts as much as once in each of 120 messages; once more in either goes first.
  const one = (n, extra = '') => at => chat('one', 'First', at, [Array(n).fill('tulip').join(' ') + extra]);
  const many = n => at => chat('many', 'Second', at, Array(n).fill('a tulip'));
  assert.deepStrictEqual(both(one(120), many(120), 'tulip'), [['many', 'one'], ['one', 'many']], 'the same score: the newer first');
  assert.deepStrictEqual(both(one(121), many(120), 'tulip'), [['one', 'many'], ['one', 'many']]);
  assert.deepStrictEqual(both(one(120), many(121), 'tulip'), [['many', 'one'], ['many', 'one']]);
  // Places that overlap count once, from the left: 'aaa' is twice in 'aaaaaa' and once in 'aaaa', as split counts it.
  const six = at => chat('six', 'Six', at, ['aaaaaa']), two = at => chat('two', 'Two', at, ['aaa and aaa']), four = at => chat('four', 'Four', at, ['aaaa', 'aaaa']);
  assert.deepStrictEqual(both(six, two, 'aaa'), [['two', 'six'], ['six', 'two']]);
  assert.deepStrictEqual(both(four, two, 'aaa'), [['two', 'four'], ['four', 'two']]);
  // A word that folds to nothing (an accent typed on its own) is found everywhere and counts as split counted it, the
  // characters of a text less one: 'abcd' and an empty message (3 and -1) as much as 'abc' (2), more than 'ab' and 'c'.
  const accent = '\u0301';
  const e = at => chat('e', 'E', at, ['abc']), g = at => chat('g', 'G', at, ['abcd', '']), f = at => chat('f', 'F', at, ['ab', 'c']);
  assert.deepStrictEqual(both(e, g, accent), [['g', 'e'], ['e', 'g']]);
  assert.deepStrictEqual(order([e(1), f(2)], accent), ['e', 'f']);
  assert.deepStrictEqual(findChats([e(1)], accent + ' abc', textOf).terms, ['', 'abc'], 'and the search ends');
});

test('hitsIn gives the places of every word in the text as written', async () => {
  // Find in a chat (ui/findbar.js) marks these places in the text nodes of the page: [start, end] in the text as it
  // stands there, in reading order, so that a word folded to find it is marked whole, accents and all.
  const { fold, hitsIn } = await load();
  const words = (text, hits) => hits.map(([s, e]) => text.slice(s, e));
  const t1 = 'Café crème and CAFE';
  assert.deepStrictEqual(hitsIn(t1, ['cafe']), [[0, 4], [15, 19]]);
  assert.deepStrictEqual(words(t1, hitsIn(t1, ['creme', 'cafe'])), ['Café', 'crème', 'CAFE'], 'in reading order, whatever the order of the words');
  // A Greek word ends in ς, which counts as σ: a word typed with σ or with ς is found and marked whole.
  const t2 = 'ο λόγος μου';
  assert.deepStrictEqual(hitsIn(t2, ['λογοσ']), [[2, 7]]);
  assert.deepStrictEqual(words(t2, hitsIn(t2, ['λογοσ'])), ['λόγος']);
  // A Korean syllable falls apart into its letters when folded; the place is the syllables as written.
  const t3 = '서울 여행 계획';
  assert.deepStrictEqual(hitsIn(t3, [fold('여행')]), [[3, 5]]);
  // An accent written as a character of its own belongs to the letter before it, and so to the word.
  const t4 = 'we met Ame\u0301lie today';
  assert.deepStrictEqual(words(t4, hitsIn(t4, ['amelie'])), ['Ame\u0301lie']);
  assert.deepStrictEqual(hitsIn('cafe\u0301', ['cafe']), [[0, 5]]);
  // A character outside the common range takes two places in the text.
  assert.deepStrictEqual(hitsIn('I 😀 apple', ['apple']), [[5, 10]]);
  // Places that overlap are marked once: the first from the left, and of two that start together the longer one.
  assert.deepStrictEqual(words('pineapple apple', hitsIn('pineapple apple', ['apple', 'pineapple'])), ['pineapple', 'apple']);
  assert.deepStrictEqual(hitsIn('apple pie', ['app', 'apple']), [[0, 5]]);
  assert.deepStrictEqual(hitsIn('aaaa', ['aa']), [[0, 2], [2, 4]]);
  assert.deepStrictEqual(hitsIn('aaaaa', ['aaa']), [[0, 3]]);
  // At most max, the first ones.
  assert.deepStrictEqual(hitsIn('apple apple apple', ['apple'], 2), [[0, 5], [6, 11]]);
  assert.deepStrictEqual(hitsIn('apple apple', ['apple'], 0), []);
  // Nothing to find: no word, a word that folds to nothing (an accent typed on its own), no text, a word not there.
  assert.deepStrictEqual(hitsIn('apple', []), []);
  assert.deepStrictEqual(hitsIn('apple', ['', fold('\u0301')]), []);
  assert.deepStrictEqual(hitsIn(null, ['apple']), []);
  assert.deepStrictEqual(hitsIn('pear', ['apple']), []);
});

test('filterChats keeps the chats with files, the archived ones, and those used since a time', async () => {
  // The filter row under the search box (ui/sidebar.js). A chat has files when a message of the versions shown holds a
  // block with a fileName (an attachment, also one kept on the server or shortened away: its name stays); the other
  // versions of an answer are not what the chat shows. The time is by updatedAt, counted back from now.
  const { filterChats } = await load();
  const DAY = 864e5, now = Date.UTC(2026, 11, 30);
  const file = name => ({ role: 'user', content: [{ type: 'text', text: 'see the file' }, { type: 'text', fileName: name, text: '…' }] });
  const plain = { role: 'user', content: [{ type: 'text', text: 'no file' }] };
  const a = chat('a', 'A', now - 2 * DAY, [], { messages: [file('plan.pdf'), { role: 'assistant', content: [{ type: 'text', text: 'ok' }] }] });
  const b = chat('b', 'B', now - 10 * DAY, [], { archived: true, messages: [plain] });
  const c = chat('c', 'C', now - 40 * DAY, [], { messages: [plain, { role: 'assistant', content: [{ type: 'image', fileName: 'shot.png', stored: { fid: 'x' } }] }] });
  const d = chat('d', 'D', now - 400 * DAY, [], { archived: true, messages: [plain, { role: 'assistant', content: [{ type: 'text', text: 'now' }], versions: [[{ role: 'assistant', content: [{ type: 'text', fileName: 'old.txt', text: 'then' }] }]] }] });
  const e = chat('e', 'E', now, ['only text', 'a reply in text']);                        // messages with text instead of content
  const list = [a, b, c, d, e], before = list.map(x => x.id);
  const ids = f => filterChats(list, f, now).map(x => x.id);
  assert.deepStrictEqual(ids({ files: false, archived: false, since: '' }), ['a', 'b', 'c', 'd', 'e'], 'no filter keeps them all');
  assert.deepStrictEqual(ids({ files: true, archived: false, since: '' }), ['a', 'c'], 'a file in another version of an answer does not count');
  assert.deepStrictEqual(ids({ files: false, archived: true, since: '' }), ['b', 'd']);
  assert.deepStrictEqual(ids({ files: false, archived: false, since: 'week' }), ['a', 'e']);
  assert.deepStrictEqual(ids({ files: false, archived: false, since: 'month' }), ['a', 'b', 'e']);
  assert.deepStrictEqual(ids({ files: false, archived: false, since: 'year' }), ['a', 'b', 'c', 'e']);
  assert.deepStrictEqual(ids({ files: true, archived: false, since: 'month' }), ['a'], 'every filter that is on must hold');
  assert.deepStrictEqual(ids({ files: true, archived: true, since: '' }), []);
  // A week is seven days to the millisecond: a chat used exactly seven days ago is still in it, a moment earlier not.
  const edge = [chat('x', 'X', now - 7 * DAY), chat('y', 'Y', now - 7 * DAY - 1), chat('z', 'Z', undefined)];
  assert.deepStrictEqual(filterChats(edge, { since: 'week' }, now).map(x => x.id), ['x'], 'a chat without updatedAt is not in any time');
  assert.deepStrictEqual(filterChats(edge, { since: 'decade' }, now).map(x => x.id), ['x', 'y', 'z'], 'a time it does not know filters nothing');
  assert.deepStrictEqual(filterChats(edge, null, now).map(x => x.id), ['x', 'y', 'z']);
  // Odd messages do not stop it: a message that is no object, content that is no list, a block that is null.
  const odd = chat('o', 'O', now, [], { messages: [null, { role: 'user', content: 'text' }, { role: 'user', content: [null, 'x', { type: 'text', text: 'y' }] }] });
  assert.deepStrictEqual(filterChats([odd], { files: true }, now), []);
  // The list given is left as it was, and so are its chats.
  const out = filterChats(list, { files: false, archived: false, since: '' }, now);
  assert.notStrictEqual(out, list);
  assert.deepStrictEqual(list.map(x => x.id), before);
  assert.deepStrictEqual(out.map(x => x.id), before);
});

test('filtersOn says whether a filter is on', async () => {
  const { filtersOn, noFilters } = await load();
  assert.strictEqual(filtersOn(noFilters()), false);
  assert.deepStrictEqual(noFilters(), { files: false, archived: false, since: '' });
  assert.notStrictEqual(noFilters(), noFilters(), 'a new one each time, so that changing one leaves the next as it is');
  assert.strictEqual(filtersOn({ files: true, archived: false, since: '' }), true);
  assert.strictEqual(filtersOn({ files: false, archived: true, since: '' }), true);
  for (const since of ['week', 'month', 'year']) assert.strictEqual(filtersOn({ files: false, archived: false, since }), true, since);
  assert.strictEqual(filtersOn({ files: false, archived: false, since: 'decade' }), false, 'a time it does not know is no filter');
  assert.strictEqual(filtersOn(null), false);
  assert.strictEqual(filtersOn(undefined), false);
  assert.strictEqual(filtersOn({}), false);
});

test('groupChats with only archived gives one group of archived chats with its count', async () => {
  const { groupChats } = await load();
  const a = chat('a', 'A', 1, [], { pinned: true }), b = chat('b', 'B', 2, [], { archived: true }), c = chat('c', 'C', 3, [], { archived: true, labels: ['work'] });
  const names = r => r.groups.map(([name, items]) => [name, items.map(x => x.id)]);
  const r = groupChats([c, b, a], { searching: true, labelFilter: null, showArchived: false, inProject: null, onlyArchived: true });
  assert.deepStrictEqual(names(r), [['2 results', ['c', 'b']]]);
  assert.deepStrictEqual([r.list.map(x => x.id), r.archived.map(x => x.id)], [['c', 'b'], ['c', 'b']]);
  assert.deepStrictEqual(names(groupChats([c, b, a], { searching: true, labelFilter: 'work', showArchived: false, inProject: { name: 'Trip' }, onlyArchived: true })), [['1 result in Trip', ['c']]], 'with a label and in a project');
  assert.deepStrictEqual(names(groupChats([c, b, a], { searching: false, labelFilter: null, showArchived: false, inProject: null, onlyArchived: true })), [['2 results', ['c', 'b']]], 'only archived is a search of its own: one group with its count');
  assert.deepStrictEqual(groupChats([a], { searching: true, labelFilter: null, showArchived: false, inProject: null, onlyArchived: true }).groups, [], 'no archived chat, no group');
  assert.deepStrictEqual(names(groupChats([c, b, a], { searching: true, labelFilter: null, showArchived: false, inProject: null, onlyArchived: false })), [['3 results', ['c', 'b', 'a']]], 'without it, as before');
});

test('groupChats with now: the general list in date groups, pinned first, the order of the pool in each group', async () => {
  // A chat is in the group of the local calendar day it was last used on (updatedAt): Today, Yesterday, Previous 7 days
  // (2 to 7 days back), Previous 30 days (8 to 30), then a group per month, newest first, and Older for a chat without a
  // time that can be read. Pinned stays on top, Archived last when it is shown.
  const { groupChats } = await load();
  const now = new Date(2026, 11, 31, 10).getTime(), at = (m, d, h = 12, min = 0) => new Date(2026, m, d, h, min).getTime();
  const names = r => r.groups.map(([name, items]) => [name, items.map(x => x.id)]);
  const pool = [
    chat('morning', 'M', at(11, 31, 8)), chat('future', 'F', now + 3600e3),                 // a clock that runs ahead: Today
    chat('evening', 'E', at(11, 30, 21)), chat('three', 'T', at(11, 28, 9)), chat('twenty', 'W', at(11, 11, 15)),
    chat('sixtyone', 'S', at(9, 31, 9)), chat('pinned', 'P', new Date(2025, 10, 26, 9).getTime(), [], { pinned: true }),
    chat('fourhundred', 'H', new Date(2025, 10, 26, 9).getTime()), chat('oct', 'O', at(9, 2)),
    chat('archived', 'A', at(11, 31, 7), [], { archived: true }),
    chat('none', 'N', undefined), chat('nan', 'NaN', NaN), chat('text', 'X', 'yesterday'), chat('huge', 'Z', 1e20),
  ];
  const r = groupChats(pool, { searching: false, labelFilter: null, showArchived: false, inProject: null, now });
  assert.deepStrictEqual(names(r), [
    ['Pinned', ['pinned']], ['Today', ['morning', 'future']], ['Yesterday', ['evening']], ['Previous 7 days', ['three']],
    ['Previous 30 days', ['twenty']], ['October 2026', ['sixtyone', 'oct']], ['November 2025', ['fourhundred']],
    ['Older', ['none', 'nan', 'text', 'huge']]]);
  assert.deepStrictEqual(r.archived.map(x => x.id), ['archived']);
  assert.deepStrictEqual(r.list.map(x => x.id), pool.filter(c => !c.archived).map(c => c.id), 'the chats shown are those of the pool, in its order');
  assert.deepStrictEqual(names(groupChats(pool, { searching: false, labelFilter: null, showArchived: true, inProject: null, now })).pop(), ['Archived', ['archived']], 'Archived stays last');
  // The groups come newest first also when the pool is in another order (the chats keep theirs inside a group).
  const back = groupChats(pool.slice().reverse(), { searching: false, labelFilter: null, showArchived: false, inProject: null, now });
  assert.deepStrictEqual(names(back).map(([n]) => n), ['Pinned', 'Today', 'Yesterday', 'Previous 7 days', 'Previous 30 days', 'October 2026', 'November 2025', 'Older']);
  assert.deepStrictEqual(names(back)[1], ['Today', ['future', 'morning']]);
  // The edges of the groups: 2 and 7 days back are Previous 7 days, 8 and 30 Previous 30 days, 31 the month.
  const edges = [[2, 'Previous 7 days'], [7, 'Previous 7 days'], [8, 'Previous 30 days'], [30, 'Previous 30 days'], [31, 'November 2026']];
  for (const [days, head] of edges) {
    const g = groupChats([chat('x', 'X', at(11, 31 - days, 23, 59))], { searching: false, labelFilter: null, showArchived: false, inProject: null, now }).groups;
    assert.deepStrictEqual(g.map(([n]) => n), [head], days + ' days back');
  }
  // Without now (nothing says what time it is) the list is one group, as before.
  assert.deepStrictEqual(names(groupChats(pool, { searching: false, labelFilter: null, showArchived: false, inProject: null })).map(([n]) => n), ['Pinned', 'Chats']);
});

test('groupChats with now counts days between midnights: just after midnight is Today, just before it Yesterday, also across a change of the clocks', async () => {
  const { groupChats } = await load();
  const head = (t, now) => groupChats([chat('x', 'X', t)], { searching: false, labelFilter: null, showArchived: false, inProject: null, now }).groups.map(([n]) => n)[0];
  const midnight = new Date(2026, 11, 31).getTime();
  assert.strictEqual(head(midnight, midnight + 60e3), 'Today', 'at midnight itself');
  assert.strictEqual(head(midnight + 1000, midnight + 2000), 'Today', 'just after midnight');
  assert.strictEqual(head(midnight - 1000, midnight + 2000), 'Yesterday', 'two seconds earlier, before midnight');
  assert.strictEqual(head(new Date(2026, 11, 29, 23, 59, 59).getTime(), midnight + 1000), 'Previous 7 days', 'two days back, however few hours ago');
  // Summer time began in Brussels on 29 March 2026 at two: that day had 23 hours. Counted in 24-hour windows from ten
  // on 30 March, 9:30 on the 29th would be today, and 23:30 on the 27th two days back.
  const now = new Date(2026, 2, 30, 10).getTime();
  assert.strictEqual(new Date(2026, 2, 30).getTimezoneOffset() !== new Date(2026, 2, 28).getTimezoneOffset(), true, 'the clocks changed in between');
  assert.strictEqual(head(new Date(2026, 2, 29, 9, 30).getTime(), now), 'Yesterday');
  assert.strictEqual(head(new Date(2026, 2, 29, 0, 30).getTime(), now), 'Yesterday');
  assert.strictEqual(head(new Date(2026, 2, 28, 23, 30).getTime(), now), 'Previous 7 days');
  assert.strictEqual(head(new Date(2026, 2, 28, 0, 30).getTime(), now), 'Previous 7 days');
  assert.strictEqual(head(new Date(2026, 2, 23, 0, 30).getTime(), now), 'Previous 7 days', 'seven days back');
  assert.strictEqual(head(new Date(2026, 2, 22, 23, 30).getTime(), now), 'Previous 30 days', 'eight days back');
  // And back to winter time on 25 October 2026 (a day of 25 hours).
  const later = new Date(2026, 9, 26, 0, 30).getTime();
  assert.strictEqual(head(new Date(2026, 9, 25, 0, 10).getTime(), later), 'Yesterday');
  assert.strictEqual(head(new Date(2026, 9, 24, 23, 50).getTime(), later), 'Previous 7 days');
  assert.strictEqual(head(new Date(2026, 9, 26, 0, 10).getTime(), later), 'Today');
});

test('groupChats with now: a search, a filter, a label and a project keep their one group', async () => {
  const { groupChats } = await load();
  const now = new Date(2026, 11, 31, 10).getTime(), day = 864e5;
  const names = r => r.groups.map(([name, items]) => [name, items.map(x => x.id)]);
  const a = chat('a', 'A', now - 1000, [], { labels: ['garden'] }), b = chat('b', 'B', now - 3 * day, [], { labels: ['garden'] });
  const c = chat('c', 'C', now - 90 * day, [], { labels: ['garden'], archived: true }), p = chat('p', 'P', now - 400 * day, [], { pinned: true, labels: ['garden'] });
  const pool = [a, b, c, p];
  assert.deepStrictEqual(names(groupChats(pool, { searching: true, labelFilter: null, showArchived: false, inProject: null, now })), [['4 results', ['a', 'b', 'c', 'p']]], 'a search (or a filter, which makes the list a search)');
  assert.deepStrictEqual(names(groupChats(pool.slice(0, 3), { searching: true, labelFilter: null, showArchived: false, inProject: null, now })), [['3 results', ['a', 'b', 'c']]]);
  assert.deepStrictEqual(names(groupChats(pool, { searching: false, labelFilter: 'garden', showArchived: false, inProject: null, now })), [['Pinned', ['p']], ['#garden', ['a', 'b']]], 'a label');
  assert.deepStrictEqual(names(groupChats(pool, { searching: false, labelFilter: null, showArchived: true, inProject: { name: 'Garden' }, now })), [['Pinned', ['p']], ['Chats in Garden', ['a', 'b']], ['Archived', ['c']]], 'a project');
  assert.deepStrictEqual(names(groupChats(pool, { searching: true, labelFilter: null, showArchived: false, inProject: { name: 'Garden' }, now })), [['4 results in Garden', ['a', 'b', 'c', 'p']]]);
  assert.deepStrictEqual(names(groupChats(pool, { searching: false, labelFilter: null, showArchived: false, inProject: null, onlyArchived: true, now })), [['1 result', ['c']]], 'only archived');
  assert.deepStrictEqual(names(groupChats(pool, { searching: false, labelFilter: null, showArchived: true, inProject: null, now })), [['Pinned', ['p']], ['Today', ['a']], ['Previous 7 days', ['b']], ['Archived', ['c']]]);
  assert.deepStrictEqual(groupChats([], { searching: false, labelFilter: null, showArchived: true, inProject: null, now }).groups, [], 'no chats, no heading');
});

// The check of improve2-5 (server-and-privacy) timed the list of 3,000 chats at three times its draw on 7883f4d: the
// name of a month was read with toLocaleDateString for every chat 31 days back or more, and each such call makes a new
// formatter of its own (about 57 µs). The names come from one formatter, made once, and are the same as before.
test('groupChats names the months of 5,000 old chats without a new formatter for each chat, in the same words', async () => {
  const { groupChats } = await load();
  const now = new Date(2026, 11, 31, 10).getTime(), day = 864e5;
  const pool = Array.from({ length: 5000 }, (_, i) => chat('c' + i, 'C' + i, now - (31 + (i % 1800)) * day));
  const Real = Intl.DateTimeFormat, date = Date.prototype.toLocaleDateString, str = Date.prototype.toLocaleString;
  let made = 0;
  Intl.DateTimeFormat = function (...a) { made++; return new Real(...a); };
  Date.prototype.toLocaleDateString = function (...a) { made++; return date.apply(this, a); };
  Date.prototype.toLocaleString = function (...a) { made++; return str.apply(this, a); };
  let r;
  try { r = groupChats(pool, { searching: false, labelFilter: null, showArchived: false, inProject: null, now }); }
  finally { Intl.DateTimeFormat = Real; Date.prototype.toLocaleDateString = date; Date.prototype.toLocaleString = str; }
  const heads = r.groups.map(([name]) => name);
  assert.ok(made <= heads.length, `${made} formatters for ${heads.length} groups of ${pool.length} chats`);
  // The headings are as toLocaleDateString gives them for the first day of each month (as the page showed them before).
  const month = t => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), 1).toLocaleDateString('en', { month: 'long', year: 'numeric' }); };
  assert.deepStrictEqual(heads, [...new Set(pool.map(c => month(c.updatedAt)))]);
  assert.strictEqual(heads[0], 'November 2026');
  assert.strictEqual(r.groups.reduce((n, [, items]) => n + items.length, 0), 5000, 'every chat in one group');
});
