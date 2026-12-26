'use strict';
// The formulas of a reply, taken out of its text before Markdown reads it (web/app/ui/math.js), checked without a
// browser. Markdown takes a backslash before punctuation as an escape, so \[ \{x\} \] would show as [ {x} ]: the pass
// puts a placeholder in the place of each formula ($...$, $$...$$, \(...\), \[...\]) and keeps its TeX as written,
// except where Markdown shows the text as it is (code), and except for money ("$5 and $10").
//   node --test test/unit/math.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'ui', 'math.js');
const load = () => import(pathToFileURL(FILE));
// The placeholder of the i-th formula. ui/markdown.js makes its own, of letters and digits only.
const T = i => `@${i}@`;
const item = (tex, display, source) => ({ tex, display, source });

test('the module imports nothing and names no document or window', () => {
  const text = fs.readFileSync(FILE, 'utf8');
  assert.doesNotMatch(text, /^\s*import\b|\bimport\s*\(/m, 'it imports nothing');
  assert.doesNotMatch(text, /\b(document|window|globalThis)\b/, 'it names no document or window');
});

// [text, the text with placeholders, its formulas]
const CASES = [
  // Money is no formula (pandoc's rule: a $ opens only before a character that is no space, and closes only before
  // something that is no digit; when the first $ after it does not close, the first one is text).
  ['$5 and $10', '$5 and $10', []],
  ['costs $5, or $10 with tax', 'costs $5, or $10 with tax', []],
  ['$ 5', '$ 5', []],
  ['US$5 and US$10', 'US$5 and US$10', []],
  ['a lone $ sign', 'a lone $ sign', []],
  ['$5/$10', '$5/$10', []],
  ['$5-$10', '$5-$10', []],
  ['$5,000 and $3,000', '$5,000 and $3,000', []],
  ['Prices are $5,$6 and $7', 'Prices are $5,$6 and $7', []],
  ['between $5 and$10', 'between $5 and$10', []],
  // Formulas in a line of text.
  ['$x$ and $y$', '@0@ and @1@', [item('x', false, '$x$'), item('y', false, '$y$')]],
  ['the $n$th element', 'the @0@th element', [item('n', false, '$n$')]],
  ['$5 per $\\text{kg}$', '$5 per @0@', [item('\\text{kg}', false, '$\\text{kg}$')]],
  ['price $5 (or $x$ in math)', 'price $5 (or @0@ in math)', [item('x', false, '$x$')]],
  // A backslash before punctuation is an escape, as in Markdown: \$ is a dollar, \\ a backslash.
  ['\\$5 and \\$10', '\\$5 and \\$10', []],
  ['$a \\$ b$', '@0@', [item('a \\$ b', false, '$a \\$ b$')]],
  ['\\\\$x$', '\\\\@0@', [item('x', false, '$x$')]],
  // Code is shown as written: code spans and fenced blocks keep their dollars.
  ['`$x$` stays', '`$x$` stays', []],
  ['`a` $x$ `b`', '`a` @0@ `b`', [item('x', false, '$x$')]],
  ['use `$` and `$` here', 'use `$` and `$` here', []],
  ['``code with ` and $x$``', '``code with ` and $x$``', []],
  ['```\n$x$\n```\n$y$', '```\n$x$\n```\n@0@', [item('y', false, '$y$')]],
  ['- ```js\n  let a = $b$;\n  ```\n', '- ```js\n  let a = $b$;\n  ```\n', []],
  ['~~~~\n$x$\n~~~~', '~~~~\n$x$\n~~~~', []],
  ['```\n$x$', '```\n$x$', []],
  // On a line of their own.
  ['$$x^2$$', '@0@', [item('x^2', true, '$$x^2$$')]],
  ['$$\n\\int_0^1 x\\,dx\n$$', '@0@', [item('\\int_0^1 x\\,dx', true, '$$\n\\int_0^1 x\\,dx\n$$')]],
  ['$$ a\n\n b $$', '$$ a\n\n b $$', []],
  ['\\(x\\) and \\[y\\]', '@0@ and @1@', [item('x', false, '\\(x\\)'), item('y', true, '\\[y\\]')]],
  ['\\\\(x\\\\)', '\\\\(x\\\\)', []],
  // A formula ends in its paragraph.
  ['$a$\n\n$b', '@0@\n\n$b', [item('a', false, '$a$')]],
  ['$a\n\nb$', '$a\n\nb$', []],
  // In a table, a | of the formula is the formula's.
  ['| $a|b$ | c |\n|---|---|\n| 1 | 2 |', '| @0@ | c |\n|---|---|\n| 1 | 2 |', [item('a|b', false, '$a|b$')]],
  ['| $5 | $10 |', '| $5 | $10 |', []],
  // Addresses are left as they are: a link's, an autolink and a bare one.
  ['[$x$](https://ex.example/$a$)', '[@0@](https://ex.example/$a$)', [item('x', false, '$x$')]],
  ['see https://ex.example/?a=$x$&b=$y$ now', 'see https://ex.example/?a=$x$&b=$y$ now', []],
  ['<https://ex.example/$x$>', '<https://ex.example/$x$>', []],
  // Each of these kept its address before formulas were drawn, and lost it when a formula was found in it: an address
  // with parentheses that pair up, the address of a reference definition, an autolink of another scheme, and an email
  // address (which Markdown made a link of once its formula was a placeholder of letters).
  ['[wiki](https://en.wikipedia.org/wiki/A_(b)_$x$)', '[wiki](https://en.wikipedia.org/wiki/A_(b)_$x$)', []],
  ['[ref][r2]\n\n[r2]: /local/$d$/x', '[ref][r2]\n\n[r2]: /local/$d$/x', []],
  ['<mailto:a@$b$.com>', '<mailto:a@$b$.com>', []],
  ['write to a@$e$.com', 'write to a@$e$.com', []],
  // What comes after such an address is read as before.
  ['[w](https://ex.example/A_(b)) and $y$', '[w](https://ex.example/A_(b)) and @0@', [item('y', false, '$y$')]],
  ['[w](https://ex.example/a\\)b) and $y$', '[w](https://ex.example/a\\)b) and @0@', [item('y', false, '$y$')]],
  ['  [r]: <https://ex.example/$a$> "t"\n> [q]: /b/$c$/d\n- [s]: /e/$f$\n\nsee $y$', '  [r]: <https://ex.example/$a$> "t"\n> [q]: /b/$c$/d\n- [s]: /e/$f$\n\nsee @0@', [item('y', false, '$y$')]],
  ['[not a definition] $y$', '[not a definition] @0@', [item('y', false, '$y$')]],
  ['[note]: $x$ and $y$', '[note]: @0@ and @1@', [item('x', false, '$x$'), item('y', false, '$y$')]],
  ['<ftp://ex.example/$x$> and <z $y$>', '<ftp://ex.example/$x$> and <z @0@>', [item('y', false, '$y$')]],
  ['mail a@ex.example about $y$, or cc @$z$', 'mail a@ex.example about @0@, or cc @@1@', [item('y', false, '$y$'), item('z', false, '$z$')]],
  // As in pandoc: names of the shell belong in code spans.
  ['echo $HOME/$USER', 'echo @0@USER', [item('HOME/', false, '$HOME/$')]],
  // What KaTeX makes of a formula is its business (trust off: no link); the pass only finds it.
  ['$\\href{https://ex.example}{x}$', '@0@', [item('\\href{https://ex.example}{x}', false, '$\\href{https://ex.example}{x}$')]],
  ['the area is $\\pi r', 'the area is $\\pi r', []],
  // The owner's example: Markdown ate the backslashes of this one.
  ['\\[ \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\{x\\} \\]', '@0@',
    [item('\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\{x\\}', true, '\\[ \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} \\{x\\} \\]')]],
];

test('formulas are found and money, escapes, code and addresses are left as written', async () => {
  const { mathOut } = await load();
  for (const [text, want, items] of CASES) assert.deepEqual(mathOut(text, T), { text: want, items }, JSON.stringify(text));
});

test('while a reply is written, a formula without its end yet is one partial formula to the end; money never is', async () => {
  const { mathOut } = await load();
  const open = text => mathOut(text, T, { open: true });
  assert.deepEqual(open('the area is $$\\int_0^'), { text: 'the area is @0@', items: [{ tex: '\\int_0^', display: true, source: '$$\\int_0^', partial: true }] });
  assert.deepEqual(open('so \\[a +'), { text: 'so @0@', items: [{ tex: 'a +', display: true, source: '\\[a +', partial: true }] });
  assert.deepEqual(open('so \\(a'), { text: 'so @0@', items: [{ tex: 'a', display: false, source: '\\(a', partial: true }] });
  assert.deepEqual(open('price $5 and'), { text: 'price $5 and', items: [] });
  // After a blank line no end can make it a formula any more: the opener is text, as in the finished reply.
  assert.deepEqual(open('so $$a\n\nb'), { text: 'so $$a\n\nb', items: [] });
  // A formula that is closed is a formula, also while the reply is written.
  assert.deepEqual(open('$x$ and \\(y\\) then $$z'), { text: '@0@ and @1@ then @2@',
    items: [item('x', false, '$x$'), item('y', false, '\\(y\\)'), { tex: 'z', display: true, source: '$$z', partial: true }] });
  // A finished reply has no partial formula.
  for (const text of ['the area is $$\\int_0^', 'so \\[a +', 'so \\(a']) assert.deepEqual(mathOut(text, T), { text, items: [] }, text);
});

// Found by a checker: while a reply is written, a piece can end right after the second $ of money ($5/$ before the 10
// of $5/$10 comes). That $ looked like the end of a formula, so the piece showed a formula of 5/ until the next one.
// A $ that ends a text still being written closes nothing yet: a digit may come next.
test('while a reply is written, a $ that ends the text closes no formula yet', async () => {
  const { mathOut } = await load();
  const open = text => mathOut(text, T, { open: true });
  for (const text of ['It costs $5/$', 'It costs $5-$', 'Pick $5,$', 'between $5 and$', 'so $x$']) assert.deepEqual(open(text), { text, items: [] }, text);
  assert.deepEqual(open('so $x$ and'), { text: 'so @0@ and', items: [item('x', false, '$x$')] }, 'once more has come, it is a formula');
  assert.deepEqual(open('It costs $5/$1'), { text: 'It costs $5/$1', items: [] }, 'and money stays money');
  assert.deepEqual(mathOut('so $x$', T), { text: 'so @0@', items: [item('x', false, '$x$')] }, 'a finished reply that ends in a formula has it');
});

// A code span whose end has not come yet is code that is being written: what comes after its backticks is no formula
// until it is closed (`echo $$` would show a formula of nothing for a moment, `\(\d+\)` a formula).
test('while a reply is written, nothing after a code span that is not closed yet is a formula', async () => {
  const { mathOut } = await load();
  const open = text => mathOut(text, T, { open: true });
  for (const text of ['run `echo $$', 'the regex `\\(', 'the regex `\\(\\d+\\)', 'so ``a $x$ ` b $$c$$'])
    assert.deepEqual(open(text), { text, items: [] }, text);
  assert.deepEqual(open('`a` and $$b'), { text: '`a` and @0@', items: [{ tex: 'b', display: true, source: '$$b', partial: true }] }, 'a closed code span is code');
  assert.deepEqual(open('a `b\n\n$$c'), { text: 'a `b\n\n@0@', items: [{ tex: 'c', display: true, source: '$$c', partial: true }] }, 'after a blank line no end can make it code');
  assert.deepEqual(mathOut('a lone ` then $$x$$', T), { text: 'a lone ` then @0@', items: [item('x', true, '$$x$$')] }, 'in a finished reply a lone backtick is text');
});

// Found by a checker: a reply that was cut off (stopped, broken off by an error, at the length limit) was read as one
// still being written, also by the two rules that wait for more: a $ that ended it closed nothing, and nothing after a
// lone backtick in its prose was a formula. No more of it comes, so those formulas went through Markdown, which ate
// their backslashes ('The set is ${x}$'). With open: 'cut' only a formula it had begun shows as written so far.
test('a text that was cut off reads as a finished one, but for a formula it had begun', async () => {
  const { mathOut } = await load();
  const cut = text => mathOut(text, T, { open: 'cut' });
  assert.deepEqual(cut('The set is $\\{x\\}$'), { text: 'The set is @0@', items: [item('\\{x\\}', false, '$\\{x\\}$')] }, 'a $ that ends it closes its formula');
  assert.deepEqual(cut('Press the ` key, then $\\{x\\}$ and $\\|v\\|$ more.'), { text: 'Press the ` key, then @0@ and @1@ more.',
    items: [item('\\{x\\}', false, '$\\{x\\}$'), item('\\|v\\|', false, '$\\|v\\|$')] }, 'a lone backtick is text');
  for (const text of ['so $x$', 'price $5 and', 'It costs $5 and $10', 'run `echo $x$` and $y$', 'a lone ` then $$x$$', 'so $$a\n\nb'])
    assert.deepEqual(cut(text), mathOut(text, T), text);
  assert.deepEqual(cut('the area is $$\\int_0^'), { text: 'the area is @0@', items: [{ tex: '\\int_0^', display: true, source: '$$\\int_0^', partial: true }] }, 'a half formula as written so far');
  assert.deepEqual(cut('so \\[a +'), { text: 'so @0@', items: [{ tex: 'a +', display: true, source: '\\[a +', partial: true }] });
  assert.deepEqual(cut('so \\(a'), { text: 'so @0@', items: [{ tex: 'a', display: false, source: '\\(a', partial: true }] });
});

// Found by a checker: in a text cut off right after a code span that runs to its end (cut inside `...`, or a lone
// backtick in prose), an unclosed $$, \( or \[ made the rest a partial formula, shown as a code span of its source.
// While the text was written nothing after that backtick was a formula, and a finished text has none there either: so
// it stays text when it was cut. The trade-off, taken: 'Use the regex `\(\d+' cut shows `(\d+, as the text did while
// it was written and as a finished one does.
test('a text cut off in a code span has no partial formula after its backticks', async () => {
  const { mathOut } = await load();
  const cut = text => mathOut(text, T, { open: 'cut' });
  for (const text of ['Run `ps -o pid= -p $$ | xargs echo', 'Press the ` key, then \\[a + b', 'Use the regex `\\(\\d+', 'so ``a ` b $$c']) {
    assert.deepEqual(cut(text), { text, items: [] }, text);
    assert.deepEqual(cut(text), mathOut(text, T, { open: true }), 'as while it was written: ' + text);
    assert.deepEqual(cut(text), mathOut(text, T), 'as a finished text: ' + text);
  }
  // A formula before such a code span, and one after a code span that is closed, is as before.
  assert.deepEqual(cut('so $$a `b'), { text: 'so @0@', items: [{ tex: 'a `b', display: true, source: '$$a `b', partial: true }] });
  assert.deepEqual(cut('`a` and $$b'), { text: '`a` and @0@', items: [{ tex: 'b', display: true, source: '$$b', partial: true }] });
  assert.deepEqual(cut('a `b\n\n$$c'), { text: 'a `b\n\n@0@', items: [{ tex: 'c', display: true, source: '$$c', partial: true }] }, 'after a blank line it is no code');
  assert.deepEqual(cut('Press the ` key, then $\\{x\\}$'), { text: 'Press the ` key, then @0@', items: [item('\\{x\\}', false, '$\\{x\\}$')] }, 'a closed formula is one');
});

test('a formula of more than 10,000 characters is marked long', async () => {
  const { mathOut } = await load();
  const x = n => 'x'.repeat(n);
  assert.deepEqual(mathOut(`$${x(10001)}$`, T).items, [{ tex: x(10001), display: false, source: `$${x(10001)}$`, long: true }]);
  assert.deepEqual(mathOut(`$$ ${x(10001)} $$`, T).items, [{ tex: x(10001), display: true, source: `$$ ${x(10001)} $$`, long: true }]);
  assert.deepEqual(mathOut(`\\[${x(10000)}\\]`, T).items, [item(x(10000), true, `\\[${x(10000)}\\]`)], '10,000 is not long');
});

test('the pass takes time in proportion to the text, also for openers without an end', async () => {
  const { mathOut } = await load();
  // Each opener looks for its end only in its own paragraph, and each line is read once for the ) of its links.
  for (const text of [('\\( \\[ ](a $a \n').repeat(20000), ('[a]: (((( ](( a@b $x \n').repeat(20000), '](('.repeat(100000) + ')'.repeat(1000)]) {
    const t0 = Date.now();
    assert.equal(mathOut(text, T).text, text);
    assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  }
});
