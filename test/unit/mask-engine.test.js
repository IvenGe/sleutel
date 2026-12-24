'use strict';
// How the privacy mask replaces the private values of a text (web/app/features/mask-rules.js masker and maskWith):
// the placeholders a chat's map gives them, the words it hides however they are written, and that a chat with many
// known values is masked in a time that grows with its length, not with its length times its values.
//   node --test test/unit/mask-engine.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'features', 'mask-rules.js')));

test('the same value keeps its placeholder, a new one gets the next number of its kind, also when the map has a gap', async () => {
  const { masker, maskWith } = await load();
  const st = masker(), map = {};
  assert.equal(maskWith(st, map, [], 'Mail jan@x.be and els@x.be, then jan@x.be again.'), 'Mail ⟦EMAIL-1⟧ and ⟦EMAIL-2⟧, then ⟦EMAIL-1⟧ again.');
  assert.deepEqual(map, { '⟦EMAIL-1⟧': 'jan@x.be', '⟦EMAIL-2⟧': 'els@x.be' });
  // a later text: a known value keeps its placeholder, also written in capitals, and a new one gets the next number
  assert.equal(maskWith(st, map, [], 'JAN@X.BE wrote to tom@x.be, call 0475 12 34 56.'), '⟦EMAIL-1⟧ wrote to ⟦EMAIL-3⟧, call ⟦PHONE-1⟧.');
  assert.deepEqual(Object.keys(map), ['⟦EMAIL-1⟧', '⟦EMAIL-2⟧', '⟦EMAIL-3⟧', '⟦PHONE-1⟧']);
  // a known value glued to other text, as a file name or code writes it, is replaced too
  assert.equal(maskWith(st, map, [], 'see report-jan@x.be.txt'), 'see report-⟦EMAIL-1⟧.txt');
  // Two devices merged their maps, and one entry did not come along (an export leaves out what the chat does not
  // name): there is a gap. Counting the entries of a kind would give ⟦EMAIL-3⟧ again, which stands for piet@x.be.
  const merged = { '⟦EMAIL-1⟧': 'jan@x.be', '⟦EMAIL-3⟧': 'piet@x.be', '⟦PHONE-2⟧': '0475 12 34 56' };
  assert.equal(maskWith(st, merged, [], 'To piet@x.be, ann@x.be, 0475 12 34 56 and 0476 98 76 54.'), 'To ⟦EMAIL-3⟧, ⟦EMAIL-4⟧, ⟦PHONE-2⟧ and ⟦PHONE-3⟧.');
  assert.equal(merged['⟦EMAIL-4⟧'], 'ann@x.be');
  assert.equal(merged['⟦EMAIL-3⟧'], 'piet@x.be', 'no placeholder stands for two values');
  // An entry put into the same map by other code (a pull that merges into it) counts from the next time the page
  // runs: its value keeps that placeholder, and the next new one comes after it.
  await null;
  merged['⟦EMAIL-9⟧'] = 'eva@x.be';
  assert.equal(maskWith(st, merged, [], 'Ask eva@x.be and bob@x.be.'), 'Ask ⟦EMAIL-9⟧ and ⟦EMAIL-10⟧.');
  // a placeholder already in a text is left whole, also by a known value that could stand in it
  const caps = { '⟦NAME-1⟧': 'AME', '⟦NAME-2⟧': 'ING' };
  assert.equal(maskWith(masker(), caps, [], 'Hi AME, keep ⟦NAME-1⟧ and _NAME-2_ as they are; a WARNING stays, ING goes.'),
    'Hi ⟦NAME-1⟧, keep ⟦NAME-1⟧ and _NAME-2_ as they are; a WARNING stays, ⟦NAME-2⟧ goes.');
  // a value in the keep set is left as it is
  const kept = {};
  assert.equal(maskWith(masker(), kept, ['Sofie'], 'Sofie mailed jan@x.be.', new Set(['sofie', 'jan@x.be'])), 'Sofie mailed jan@x.be.');
  assert.deepEqual(kept, {});
});

test('words are found with any space in them and with an s or digits glued on, longest first', async () => {
  const { masker, maskWith } = await load();
  const st = masker(), map = {};
  const words = ['Sofie', 'Sofie Janssens', ' Numonix ', 'Project Falcon', 'x'];
  assert.equal(maskWith(st, map, words, 'Sofie\u00a0Janssens met SOFIE and the numonix team on project\nfalcon; Sofies bike, file Sofie2024.'),
    '⟦NAME-1⟧ met ⟦NAME-4⟧ and the ⟦NAME-3⟧ team on ⟦NAME-2⟧; ⟦NAME-4⟧s bike, file ⟦NAME-4⟧2024.');
  // the placeholders go to the words longest first, each as it was given (a word of one letter is none)
  assert.deepEqual(map, { '⟦NAME-1⟧': 'Sofie Janssens', '⟦NAME-2⟧': 'Project Falcon', '⟦NAME-3⟧': 'Numonix', '⟦NAME-4⟧': 'Sofie' });
  // inside another word, or with a letter after the s, a word is no word (in a chat that does not know its value yet:
  // a known value is also hidden after other text, as in OfferteJanssens)
  const none = {};
  assert.equal(maskWith(masker(), none, words, 'TomSofie, Sofiesbike and Numonixes stay.'), 'TomSofie, Sofiesbike and Numonixes stay.');
  assert.deepEqual(none, {});
  assert.equal(maskWith(st, map, words, 'TomSofie, Sofiesbike and Numonixes.'), 'Tom⟦NAME-4⟧, Sofiesbike and Numonixes.');
  // a word added later is found from then on, with the next number
  assert.equal(maskWith(st, map, [...words, 'Tom Maes'], 'Tom\nMaes and Sofie.'), '⟦NAME-5⟧ and ⟦NAME-4⟧.');
  // a word that is gone is no longer looked for, but its value stays known in this chat and keeps its placeholder
  assert.equal(maskWith(st, map, ['Sofie'], 'tom maes and Tom Maes.'), 'tom maes and ⟦NAME-5⟧.');
});

// The map of a chat with 300 known values, half of them names and half e-mail addresses, and texts of a few sentences
// that each hold some of them, some once more in another case or glued to other text.
function chat(n) {
  const first = ['Sofie', 'Jan', 'Tom', 'Els', 'Anne', 'Pieter', 'Lies', 'Koen', 'Bart', 'Ilse', 'Marc', 'Lotte', 'Wout', 'Nina', 'Hanne'];
  const last = ['Janssens', 'Peeters', 'Maes', 'Jacobs', 'Mertens', 'Willems', 'Claes', 'Goossens', 'Wouters', 'Dubois'];
  const names = first.flatMap(f => last.map(l => `${f} ${l}`)), mails = names.map(x => x.toLowerCase().replace(' ', '.') + '@voorbeeld.be');
  const map = {}; names.forEach((x, i) => { map[`⟦NAME-${i + 1}⟧`] = x; map[`⟦EMAIL-${i + 1}⟧`] = mails[i]; });
  const texts = Array.from({ length: n }, (_, i) => {
    const a = names[(i * 7) % 150], b = names[(i * 13 + 5) % 150], m = mails[(i * 11) % 150];
    return `On day ${i} ${a} wrote to ${b} about the lease of the house in the street behind the station. `
      + `The answer went to ${m}, with a copy for ${b.toUpperCase()} and the file offerte-${m}.pdf of ${2000 + i} attached. `
      + `Nobody else was told, and the meeting of ${i % 28 + 1} March stays as it was planned.`;
  });
  return { map, words: names, texts };
}
const timed = (maskWith, masker, n) => {
  let best = Infinity, out;
  for (let k = 0; k < 3; k++) {
    const { map, words, texts } = chat(n), st = masker(), t0 = process.hrtime.bigint();
    out = texts.map(t => maskWith(st, map, words.slice(), t));
    best = Math.min(best, Number(process.hrtime.bigint() - t0) / 1e6);
  }
  return { ms: best, out };
};

test('masking 200 messages with 300 known values takes time linear in their length', async () => {
  const { masker, maskWith } = await load();
  const { ms: two, out } = timed(maskWith, masker, 200), { ms: four } = timed(maskWith, masker, 400);
  // all of it is masked: no name and no address is left, also in capitals or glued to a file name
  const { map } = chat(200), reals = Object.values(map);
  assert.deepEqual(out.filter(t => reals.some(v => t.includes(v) || t.includes(v.toUpperCase()))), []);
  assert.equal(out[0], 'On day 0 ⟦NAME-1⟧ wrote to ⟦NAME-6⟧ about the lease of the house in the street behind the station. '
    + 'The answer went to ⟦EMAIL-1⟧, with a copy for ⟦NAME-6⟧ and the file offerte-⟦EMAIL-1⟧.pdf of 2000 attached. '
    + 'Nobody else was told, and the meeting of 1 March stays as it was planned.');
  assert.ok(two < 1500, `200 messages took ${two.toFixed(0)} ms`);
  assert.ok(four < 3 * Math.max(two, 20), `400 messages took ${four.toFixed(0)} ms, 200 took ${two.toFixed(0)} ms`);
});

// What a chat sends as it is (its maskKeep, given as keep in small letters): a value the map knows, one the patterns
// find and a word alike. Its placeholder stays in the map, so that the replies that used it still show the value, and
// once it is no longer kept it is hidden again with that same placeholder.
test('a value kept as it is is left in the text however it is found, and hidden again with its placeholder', async () => {
  const { masker, maskWith } = await load();
  const st = masker(), map = {}, words = ['Sofie Janssens', 'Numonix'];
  assert.equal(maskWith(st, map, words, 'Sofie Janssens of Numonix, jan@x.be and els@x.be.'), '⟦NAME-1⟧ of ⟦NAME-2⟧, ⟦EMAIL-1⟧ and ⟦EMAIL-2⟧.');
  const keep = new Set(['sofie janssens', 'jan@x.be']), was = { ...map };
  assert.equal(maskWith(st, map, words, 'SOFIE JANSSENS of Numonix wrote from jan@x.be, also as JAN@X.BE, to els@x.be.', keep),
    'SOFIE JANSSENS of ⟦NAME-2⟧ wrote from jan@x.be, also as JAN@X.BE, to ⟦EMAIL-2⟧.');
  assert.deepEqual(map, was, 'a kept value gets no new placeholder and keeps the one it had');
  // a known value that no word or pattern finds any more (a word that is gone) is kept too
  assert.equal(maskWith(st, map, [], 'Sofie Janssens and Numonix.', keep), 'Sofie Janssens and ⟦NAME-2⟧.');
  // no longer kept: hidden again, with the placeholder it had
  assert.equal(maskWith(st, map, words, 'Sofie Janssens wrote from jan@x.be.'), '⟦NAME-1⟧ wrote from ⟦EMAIL-1⟧.');
  assert.deepEqual(map, was);
});

// Do not hide this sends a value as it is: also when a word the chat hides, or another value it knows, stands inside
// it. Before, the kept value was only left out of the values the chat knows, so the words and the patterns still went
// over it: the row said 'Sent as it is' while the model got it broken, and a part of it could become a new value.
test('a value kept as it is goes whole, also when a word or another value the chat hides stands in it', async () => {
  const { masker, maskWith } = await load();
  const keep = (...v) => new Set(v.map(x => x.toLowerCase()));
  // an e-mail address kept, the surname in it a word the chat hides: the address goes whole, and nothing new is hidden
  const mail = { '⟦EMAIL-1⟧': 'jan.peeters@voorbeeld.be' };
  assert.equal(maskWith(masker(), mail, ['Peeters'], 'say: Again jan.peeters@voorbeeld.be.', keep('jan.peeters@voorbeeld.be')), 'say: Again jan.peeters@voorbeeld.be.');
  assert.deepEqual(mail, { '⟦EMAIL-1⟧': 'jan.peeters@voorbeeld.be' });
  // the word is still hidden where it stands on its own
  assert.equal(maskWith(masker(), { ...mail }, ['Peeters'], 'Peeters wrote from jan.peeters@voorbeeld.be.', keep('jan.peeters@voorbeeld.be')),
    '⟦NAME-1⟧ wrote from jan.peeters@voorbeeld.be.');
  // a company kept with a word in it: whole, and no part of it becomes a value of its own
  const org = { '⟦ORG-1⟧': 'Numonix Services BV' };
  assert.equal(maskWith(masker(), org, ['Numonix'], 'say: Pay Numonix Services BV.', keep('Numonix Services BV')), 'say: Pay Numonix Services BV.');
  assert.deepEqual(org, { '⟦ORG-1⟧': 'Numonix Services BV' });
  // a full name kept, its surname hidden on its own (the local model adds the surname of each full name it finds)
  const names = () => ({ '⟦NAME-1⟧': 'Jan Peeters', '⟦NAME-2⟧': 'Peeters' }), both = ['Jan Peeters', 'Peeters'];
  assert.equal(maskWith(masker(), names(), both, 'say: Ask Jan Peeters, not Peeters.', keep('Jan Peeters')), 'say: Ask Jan Peeters, not ⟦NAME-2⟧.');
  // also where only the words find it, in capitals
  assert.equal(maskWith(masker(), names(), both, 'ASK JAN PEETERS.', keep('Jan Peeters')), 'ASK JAN PEETERS.');
  // the longer value still goes first: with only the surname kept, the full name stays hidden
  assert.equal(maskWith(masker(), names(), both, 'Ask Jan Peeters and Peeters.', keep('Peeters')), 'Ask ⟦NAME-1⟧ and Peeters.');
  // a kept address written in other capitals than the chat knows it, as its pattern finds it, goes whole as well
  assert.equal(maskWith(masker(), { ...mail }, ['Peeters'], 'Mail Jan.Peeters@Voorbeeld.be now.', keep('jan.peeters@voorbeeld.be')), 'Mail Jan.Peeters@Voorbeeld.be now.');
  // what the text writes that looks like the mark a kept value stands under for a moment is left as it is
  assert.equal(maskWith(masker(), { ...mail }, ['Peeters'], 'Keep ⟦KEPT-0⟧, ⟦KEPTX-0⟧ and jan.peeters@voorbeeld.be.', keep('jan.peeters@voorbeeld.be')),
    'Keep ⟦KEPT-0⟧, ⟦KEPTX-0⟧ and jan.peeters@voorbeeld.be.');
  // what is around a kept value is masked as it would be around its placeholder
  assert.equal(maskWith(masker(), { ...mail, '⟦NAME-1⟧': 'Janssens' }, [], 'Janssensjan.peeters@voorbeeld.be, 0475 12 34 56.', keep('jan.peeters@voorbeeld.be')),
    '⟦NAME-1⟧jan.peeters@voorbeeld.be, ⟦PHONE-1⟧.');
});

// A kept value shields what stands inside it, never a longer value that holds it: a full name the chat hides that
// starts with a kept first name, another address or a longer number that holds a kept one, a double name with a kept
// surname. Before, the kept value was marked where the chat knows it before the patterns and the words ran, so they no
// longer saw the longer value: it went to the cloud model whole, or, kept as well, lost a word the chat hides in it.
test('a longer value that holds a kept value is hidden whole, or goes whole when it is kept too', async () => {
  const { masker, maskWith } = await load();
  const keep = (...v) => new Set(v.map(x => x.toLowerCase()));
  const run = (map, words, text, kept) => { const m = { ...map }; return [maskWith(masker(), m, words, text, keep(...kept)), m]; };
  // a first name kept, a full name the chat hides (a word, from you or the local model) that starts with it
  assert.deepEqual(run({ '⟦NAME-1⟧': 'Jan' }, ['Jan', 'Jan Willemsen'], 'Ask Jan Willemsen and Jan.', ['Jan']),
    ['Ask ⟦NAME-2⟧ and Jan.', { '⟦NAME-1⟧': 'Jan', '⟦NAME-2⟧': 'Jan Willemsen' }]);
  // an address kept, another address that holds it, found by its pattern
  assert.deepEqual(run({ '⟦EMAIL-1⟧': 'info@numonix.be' }, [], 'Write to sales-info@numonix.be and info@numonix.be.', ['info@numonix.be']),
    ['Write to ⟦EMAIL-2⟧ and info@numonix.be.', { '⟦EMAIL-1⟧': 'info@numonix.be', '⟦EMAIL-2⟧': 'sales-info@numonix.be' }]);
  // the same with the full name known already, and with only the words of the chat
  assert.deepEqual(run({ '⟦NAME-1⟧': 'Jan', '⟦NAME-2⟧': 'Jan Willemsen' }, ['Jan', 'Jan Willemsen'], 'Ask Jan Willemsen and Jan.', ['Jan']),
    ['Ask ⟦NAME-2⟧ and Jan.', { '⟦NAME-1⟧': 'Jan', '⟦NAME-2⟧': 'Jan Willemsen' }]);
  assert.deepEqual(run({}, ['Jan', 'Jan Willemsen'], 'Ask Jan Willemsen and Jan.', ['Jan']), ['Ask ⟦NAME-1⟧ and Jan.', { '⟦NAME-1⟧': 'Jan Willemsen' }]);
  // a number kept, a longer number that starts with it
  assert.deepEqual(run({ '⟦PHONE-1⟧': '0475 12 34 56' }, [], 'Call 0475 12 34 567 or 0475 12 34 56.', ['0475 12 34 56']),
    ['Call ⟦PHONE-2⟧ or 0475 12 34 56.', { '⟦PHONE-1⟧': '0475 12 34 56', '⟦PHONE-2⟧': '0475 12 34 567' }]);
  // a surname kept, a double name the chat hides that ends with it
  assert.deepEqual(run({ '⟦NAME-1⟧': 'Peeters' }, ['Peeters', 'Claes-Peeters'], 'Ask Claes-Peeters and Peeters.', ['Peeters']),
    ['Ask ⟦NAME-2⟧ and Peeters.', { '⟦NAME-1⟧': 'Peeters', '⟦NAME-2⟧': 'Claes-Peeters' }]);
  // a name kept glued to an address: the address is hidden whole, as it was before the name was kept
  assert.deepEqual(run({ '⟦NAME-1⟧': 'Jan' }, [], 'Mail Jan@numonix.be or Jan.', ['Jan']), ['Mail ⟦EMAIL-1⟧ or Jan.', { '⟦NAME-1⟧': 'Jan', '⟦EMAIL-1⟧': 'Jan@numonix.be' }]);
  // the longer value kept as well: both go as they are, and nothing new is hidden
  assert.deepEqual(run({ '⟦NAME-1⟧': 'Jan' }, ['Jan', 'Jan Willemsen'], 'Ask Jan Willemsen and Jan.', ['Jan', 'Jan Willemsen']),
    ['Ask Jan Willemsen and Jan.', { '⟦NAME-1⟧': 'Jan' }]);
  assert.deepEqual(run({ '⟦EMAIL-1⟧': 'info@numonix.be' }, [], 'Write to sales-info@numonix.be and info@numonix.be.', ['info@numonix.be', 'sales-info@numonix.be']),
    ['Write to sales-info@numonix.be and info@numonix.be.', { '⟦EMAIL-1⟧': 'info@numonix.be' }]);
  // also when a word the chat hides stands in the rest of the longer kept value: it is not broken there either
  assert.deepEqual(run({ '⟦NAME-1⟧': 'Jan' }, ['Jan', 'Jan Willemsen', 'Willemsen'], 'Ask Jan Willemsen and Jan.', ['Jan', 'Jan Willemsen']),
    ['Ask Jan Willemsen and Jan.', { '⟦NAME-1⟧': 'Jan' }]);
  assert.deepEqual(run({ '⟦EMAIL-1⟧': 'info@numonix.be' }, ['Sales'], 'Write to sales-info@numonix.be and info@numonix.be.', ['info@numonix.be', 'sales-info@numonix.be']),
    ['Write to sales-info@numonix.be and info@numonix.be.', { '⟦EMAIL-1⟧': 'info@numonix.be' }]);
  // a company kept, a longer company: the kept one goes whole, the other is hidden (the company pattern takes a word in
  // capitals before it as well, Pay, so it does not decide what a kept value holds)
  assert.deepEqual(run({ '⟦ORG-1⟧': 'Numonix BV' }, ['Numonix'], 'Pay Numonix BV and Numonix Services BV.', ['Numonix BV']),
    ['Pay Numonix BV and ⟦ORG-2⟧.', { '⟦ORG-1⟧': 'Numonix BV', '⟦ORG-2⟧': 'Numonix Services BV' }]);
  // a word kept that a company starts with: the rest of the company is hidden, as it is next to the word's placeholder
  // when the word is not kept
  assert.deepEqual(run({ '⟦NAME-1⟧': 'Numonix' }, ['Numonix'], 'Pay Numonix Services BV.', []), ['Pay ⟦NAME-1⟧ ⟦ORG-1⟧.', { '⟦NAME-1⟧': 'Numonix', '⟦ORG-1⟧': 'Services BV' }]);
  assert.deepEqual(run({ '⟦NAME-1⟧': 'Numonix' }, ['Numonix'], 'Pay Numonix Services BV.', ['Numonix']), ['Pay Numonix ⟦ORG-1⟧.', { '⟦NAME-1⟧': 'Numonix', '⟦ORG-1⟧': 'Services BV' }]);
  // a kept value that only something inside it overlaps, or that stands next to another value, still goes whole
  assert.deepEqual(run({ '⟦EMAIL-1⟧': 'jan.peeters@voorbeeld.be' }, ['Peeters', 'Jan'], 'Mail jan.peeters@voorbeeld.be, Jan Peeters.', ['jan.peeters@voorbeeld.be']),
    ['Mail jan.peeters@voorbeeld.be, ⟦NAME-2⟧ ⟦NAME-1⟧.', { '⟦EMAIL-1⟧': 'jan.peeters@voorbeeld.be', '⟦NAME-1⟧': 'Peeters', '⟦NAME-2⟧': 'Jan' }]);
});

// A kept number with another number one gap before or after it (a space, a slash, a dash): the patterns of numbers
// read groups split by one such character as one number, so the kept value and its neighbour were one hit, and that
// hit counted as a longer value that holds the kept one. Before, the kept value was then hidden along with as much of
// the neighbour as the pattern reaches (a long number stops after five groups), and the rest of the neighbour went to
// the cloud model: 'Call ⟦PHONE-2⟧ 567 today.'. A number that goes on from the kept value inside a group, a digit right
// before or after it, is still a longer value, hidden whole.
test('a kept number next to another number goes as it is, and the other number is hidden whole', async () => {
  const { masker, maskWith } = await load();
  // [what, the kept value's placeholder, the kept value, the text, the other value, the placeholder it gets]
  const apart = [
    ['a phone after a space', '⟦PHONE-1⟧', '+32 475 12 34 56', 'Call +32 475 12 34 56 0475 12 34 567 today.', '0475 12 34 567', '⟦PHONE-2⟧'],
    ['a phone after a slash', '⟦PHONE-1⟧', '+32 475 12 34 56', 'Call +32 475 12 34 56/0475 12 34 567 today.', '0475 12 34 567', '⟦PHONE-2⟧'],
    ['a phone after a dash', '⟦PHONE-1⟧', '0475 12 34 56', 'Tel 0475 12 34 56-02 123 45 67 now.', '02 123 45 67', '⟦PHONE-2⟧'],
    ['a card number after a kept phone', '⟦PHONE-1⟧', '0475 12 34 56', 'Card 0475 12 34 56 4111 1111 1111 1111 ok.', '4111 1111 1111 1111', '⟦NUMBER-1⟧'],
    ['an account number after a kept one', '⟦IBAN-1⟧', 'BE68 5390 0754 7034', 'Pay BE68 5390 0754 7034 BE71 0961 2345 6769 now.', 'BE71 0961 2345 6769', '⟦IBAN-2⟧'],
    ['a national number after a kept one', '⟦NUMBER-1⟧', '123-45-6789', 'Ids 123-45-6789 987-65-4321 end.', '987-65-4321', '⟦NUMBER-2⟧'],
    ['a national number before a kept one', '⟦NUMBER-1⟧', '123-45-6789', 'Ids 987-65-4321 123-45-6789 end.', '987-65-4321', '⟦NUMBER-2⟧'],
    ['a phone before a kept phone', '⟦PHONE-1⟧', '0475 12 34 56', 'Tel 02 123 4567 0475 12 34 56 now.', '02 123 4567', '⟦PHONE-2⟧'],
  ];
  for (const [what, keptPh, kept, text, other, ph] of apart) {
    const map = { [keptPh]: kept }, out = maskWith(masker(), map, [], text, new Set([kept.toLowerCase()]));
    assert.equal(out, text.replace(other, ph), `${what}: the kept value goes as it is and the other is hidden whole`);
    assert.deepEqual(map, { [keptPh]: kept, [ph]: other }, `${what}: one new row, the other value alone`);
    // nothing of the other value is left in the text: no group of its digits outside the kept value
    const rest = out.replace(kept, '');
    assert.deepEqual(other.match(/\d+/g).filter(g => rest.includes(g)), [], `${what}: part of the other value went out: ${out}`);
  }
  // a longer number that holds the kept value inside a group, from the right or from the left: hidden whole
  const inside = (text, map, kept) => { const m = { ...map }; return [maskWith(masker(), m, [], text, new Set([kept.toLowerCase()])), m]; };
  assert.deepEqual(inside('Call 0475 12 34 567 or 0475 12 34 56.', { '⟦PHONE-1⟧': '0475 12 34 56' }, '0475 12 34 56'),
    ['Call ⟦PHONE-2⟧ or 0475 12 34 56.', { '⟦PHONE-1⟧': '0475 12 34 56', '⟦PHONE-2⟧': '0475 12 34 567' }]);
  assert.deepEqual(inside('Ref 10475 12 34 56 and 0475 12 34 56.', { '⟦PHONE-1⟧': '0475 12 34 56' }, '0475 12 34 56'),
    ['Ref ⟦NUMBER-1⟧ and 0475 12 34 56.', { '⟦PHONE-1⟧': '0475 12 34 56', '⟦NUMBER-1⟧': '10475 12 34 56' }]);
  assert.deepEqual(inside('Pay BE68 5390 0754 70345 or BE68 5390 0754 7034.', { '⟦IBAN-1⟧': 'BE68 5390 0754 7034' }, 'BE68 5390 0754 7034'),
    ['Pay ⟦IBAN-2⟧ or BE68 5390 0754 7034.', { '⟦IBAN-1⟧': 'BE68 5390 0754 7034', '⟦IBAN-2⟧': 'BE68 5390 0754 70345' }]);
  // an address still holds a kept address across a dash, as before: there the dash is part of the address
  assert.deepEqual(inside('Write to sales-info@numonix.be and info@numonix.be.', { '⟦EMAIL-1⟧': 'info@numonix.be' }, 'info@numonix.be'),
    ['Write to ⟦EMAIL-2⟧ and info@numonix.be.', { '⟦EMAIL-1⟧': 'info@numonix.be', '⟦EMAIL-2⟧': 'sales-info@numonix.be' }]);
});

// What maskWith gives with a value kept, and what it gives without keep with the kept value put back in place of its
// placeholder: [with keep, its map, without keep put back, that map].
const keptAndNot = async (map, text, kept) => {
  const { masker, maskWith } = await load();
  const mk = { ...map }, m0 = { ...map }, ph = Object.keys(map).find(p => map[p].toLowerCase() === kept.toLowerCase());
  const out = maskWith(masker(), mk, [], text, new Set([kept.toLowerCase()])), none = maskWith(masker(), m0, [], text);
  return [out, mk, none.split(ph).join(map[ph]), m0];
};

// A kept number that a longer number holds inside a group (a digit glued to it), with more of the run one gap after it:
// the patterns of numbers stop after a few groups (a long number after seven, an account number after nine), so their
// hit ends before the run does. Before, the kept value was let go for that hit, valuesIn hid the hit, and the rest of
// the run, too short to be a number on its own, went to the cloud model ('Call ⟦PHONE-2⟧ 678 now.'), although without
// keep it is hidden. A hit that its pattern cuts off lets nothing go: the text is masked as it is around the kept
// value's placeholder, so nothing goes out that goes out without keep.
test('a kept number in a run of numbers longer than its pattern reaches lets no part of the run through', async () => {
  const P = { '⟦PHONE-1⟧': '0475 12 34 56' }, I = { '⟦IBAN-1⟧': 'BE68 5390 0754 7034' };
  // [what, map, kept value, text, output, new rows, what must not go out]
  const cut = [
    ['a longer number that holds the kept phone, then a phone', P, '0475 12 34 56', 'Call 0475 12 34 567 02 123 45 678 now.',
      'Call 0475 12 34 56⟦NUMBER-1⟧ now.', { '⟦NUMBER-1⟧': '7 02 123 45 678' }, /678|02 123/],
    ['two longer numbers that hold the kept phone', P, '0475 12 34 56', 'Call 0475 12 34 567 0475 12 34 5678 now.',
      'Call 0475 12 34 567 0475 12 34 5678 now.', {}, null],
    ['an account number that holds the kept one, then more groups', I, 'BE68 5390 0754 7034', 'Pay BE68 5390 0754 70341234 5678 9012 3456 7890 123 456 now.',
      'Pay BE68 5390 0754 7034⟦NUMBER-1⟧ now.', { '⟦NUMBER-1⟧': '1234 5678 9012 3456 7890 123 456' }, /123 456|7890/],
  ];
  for (const [what, map, kept, text, want, rows, never] of cut) {
    const [out, mk, none, m0] = await keptAndNot(map, text, kept);
    assert.equal(out, want, `${what}: masked as around the kept value's placeholder`);
    assert.deepEqual(mk, { ...map, ...rows }, `${what}: the rows`);
    assert.equal(out, none, `${what}: the same as without keep, with the kept value in place of its placeholder`);
    assert.deepEqual(mk, m0, `${what}: the same rows as without keep`);
    if (never) assert.doesNotMatch(out, never, `${what}: part of the run went out`);
  }
  // a longer number that the pattern takes whole is still hidden whole
  for (const text of ['Call 0475 12 34 567 now.', 'Call 0475 12 34 567 02 12 now.']) {
    const [out, mk] = await keptAndNot(P, text, '0475 12 34 56');
    assert.equal(out, 'Call ⟦PHONE-2⟧ now.', text);
    assert.deepEqual(mk, { ...P, '⟦PHONE-2⟧': text.slice(5, -5) }, text);
  }
});

// A kept account number or IP address that a longer one holds inside a group, with more numbers glued to it by a dash,
// a slash or a dot: the pattern of account numbers does not read those, the pattern of IP addresses stops after four
// groups, so their hit ends before the run does. Before, the kept value was let go for that hit, and the rest of the
// run went to the cloud model ('Pay ⟦IBAN-2⟧-678-90123 now.'), where without keep it is hidden as a number of its own.
test('a kept account number or IP address with more numbers glued to it lets no part of them through', async () => {
  const I = { '⟦IBAN-1⟧': 'BE68 5390 0754 7034' }, A = { '⟦IP-1⟧': '192.168.1.2' };
  // [map, kept value, text, output, new rows, what must not go out]
  const glued = [
    [I, 'BE68 5390 0754 7034', 'Pay BE68 5390 0754 70345-678-90123 now.', 'Pay BE68 5390 0754 7034⟦NUMBER-1⟧ now.', { '⟦NUMBER-1⟧': '5-678-90123' }, /678|90123/],
    [I, 'BE68 5390 0754 7034', 'Pay BE68 5390 0754 70345/678/90123 now.', 'Pay BE68 5390 0754 7034⟦NUMBER-1⟧ now.', { '⟦NUMBER-1⟧': '5/678/90123' }, /678|90123/],
    [A, '192.168.1.2', 'Hosts 192.168.1.20.123.45.67 ok.', 'Hosts 192.168.1.2⟦IP-2⟧ ok.', { '⟦IP-2⟧': '0.123.45.67' }, /123\.45|45\.67/],
  ];
  for (const [map, kept, text, want, rows, never] of glued) {
    const [out, mk, none, m0] = await keptAndNot(map, text, kept);
    assert.equal(out, want, `${text}: masked as around the kept value's placeholder`);
    assert.deepEqual(mk, { ...map, ...rows }, `${text}: the rows`);
    assert.deepEqual([out, mk], [none, m0], `${text}: the same as without keep, with the kept value in place of its placeholder`);
    assert.doesNotMatch(out, never, `${text}: part of the run went out`);
  }
});

// A longer number that holds the kept one inside a group, with a lone digit or a short word after it: a lone digit is
// no group the pattern of numbers takes, so the run ends with the hit, and the longer number is hidden whole. Before,
// any digit after a gap counted as more of the run, and the longer number went to the cloud model as it is.
test('a longer number that holds a kept one is hidden whole, also with a lone digit after it', async () => {
  const P = { '⟦PHONE-1⟧': '0475 12 34 56' }, I = { '⟦IBAN-1⟧': 'BE68 5390 0754 7034' };
  const run = async (map, kept, text) => { const [out, mk] = await keptAndNot(map, text, kept); return [out, mk]; };
  assert.deepEqual(await run(P, '0475 12 34 56', 'Call 0475 12 34 567 3 times.'), ['Call ⟦PHONE-2⟧ 3 times.', { ...P, '⟦PHONE-2⟧': '0475 12 34 567' }]);
  assert.deepEqual(await run(P, '0475 12 34 56', 'Call 0475 12 34 567 2x now.'), ['Call ⟦PHONE-2⟧ 2x now.', { ...P, '⟦PHONE-2⟧': '0475 12 34 567' }]);
  assert.deepEqual(await run(I, 'BE68 5390 0754 7034', 'Pay BE68 5390 0754 70341 2 now.'), ['Pay ⟦IBAN-2⟧ 2 now.', { ...I, '⟦IBAN-2⟧': 'BE68 5390 0754 70341' }]);
});

// A longer number that holds the kept one inside a group, one gap after a date or an amount: the pattern of numbers reads
// a date on its own, and an amount (1.250,00) ends no run it reads, so the longer number holds nothing of the text
// before the gap, and it is hidden whole. Since 3454711 a hit that starts with digits after a gap and two digits
// counted as cut off from a run before it, also after a date or an amount, and the longer number went to the cloud
// model as it is ('On 03.12.2026 0475 12 34 567 now.'). After any other digits the hit is still cut off: a run that
// reaches into it can be one the pattern reads otherwise once the kept value is let go (an account number before it, a
// number that starts after another kept value), and then part of it would go out.
test('a longer number that holds a kept one is hidden whole, also right after a date or an amount', async () => {
  const P = { '⟦PHONE-1⟧': '0475 12 34 56' };
  // [text, output, new rows]
  for (const [text, want, rows] of [
    ['On 03.12.2026 0475 12 34 567 now.', 'On 03.12.2026 ⟦PHONE-2⟧ now.', { '⟦PHONE-2⟧': '0475 12 34 567' }],
    ['On 3.12.2026 0475 12 34 567 now.', 'On 3.12.2026 ⟦PHONE-2⟧ now.', { '⟦PHONE-2⟧': '0475 12 34 567' }],
    ['On 2026-12-03 0475 12 34 567 now.', 'On 2026-12-03 ⟦PHONE-2⟧ now.', { '⟦PHONE-2⟧': '0475 12 34 567' }],
    ['Pay 1.250,00 0475 12 34 567 now.', 'Pay 1.250,00 ⟦PHONE-2⟧ now.', { '⟦PHONE-2⟧': '0475 12 34 567' }],
    ['On 03.12.2026 120475 12 34 56 now.', 'On 03.12.2026 ⟦NUMBER-1⟧ now.', { '⟦NUMBER-1⟧': '120475 12 34 56' }],
    ['Pay 1.250,00 120475 12 34 56 now.', 'Pay 1.250,00 ⟦NUMBER-1⟧ now.', { '⟦NUMBER-1⟧': '120475 12 34 56' }],
  ]) {
    const [out, mk] = await keptAndNot(P, text, '0475 12 34 56');
    assert.deepEqual([out, mk], [want, { ...P, ...rows }], `${text}: the longer number is hidden whole`);
  }
  // the kept number alone after a date goes as it is
  assert.deepEqual((await keptAndNot(P, 'On 03.12.2026 0475 12 34 56 now.', '0475 12 34 56')).slice(0, 2), ['On 03.12.2026 0475 12 34 56 now.', P]);
  // after other digits the hit is still cut off: nothing of the number before it goes out that does not without keep
  for (const [map, kept, text, never] of [
    [{ '⟦IP-1⟧': '192.168.1.2' }, '192.168.1.2', 'Tel 02 123 45 67-192.168.1.27@x.be now.', /123 45/],
    [{ '⟦PHONE-1⟧': '0475 98 76 54' }, '0475 98 76 54', 'Ids BE68 5390 0754 70340475 98 76 54/+32 2 123 45 67 now.', /5390|123 45 67/],
  ]) {
    const [out, mk, none, m0] = await keptAndNot(map, text, kept);
    assert.deepEqual([out, mk], [none, m0], `${text}: the same as without keep, with the kept value in place of its placeholder`);
    assert.doesNotMatch(out, never, `${text}: part of the other number went out`);
  }
  // a kept card number glued to a year, after a number that starts after another kept value: the card number goes whole
  const { masker, maskWith } = await load();
  const two = { '⟦PHONE-1⟧': '02/123.45.67', '⟦NUMBER-2⟧': '4111 1111 1111 1111' }, m = { ...two };
  assert.equal(maskWith(masker(), m, [], 'Tel: 02/123.45.67.987-65-4321 4111 1111 1111 11112026 today.', new Set(['02/123.45.67', '4111 1111 1111 1111'])),
    'Tel: 02/123.45.67.⟦NUMBER-3⟧ 4111 1111 1111 11112026 today.');
  assert.deepEqual(m, { ...two, '⟦NUMBER-3⟧': '987-65-4321' });
});

// A longer value that holds the kept one, with two digits and a letter one gap after it ('12x', '25th', '10am'): the
// pattern of numbers takes no group that a letter follows, so those digits are no more of a run, and the longer value
// is hidden whole. Since 3454711 (for a phone number since ccb7b1b) any two digits after a gap counted as more of the
// run, and the longer value went to the cloud model as it is ('Call info@numonix.be7 12x now.'). Digits that the
// pattern does take, or that are a kept value's, still cut the hit off: then it is masked as without keep.
test('a longer value that holds a kept one is hidden whole, also with two digits and a letter after it', async () => {
  const P = { '⟦PHONE-1⟧': '0475 12 34 56' }, E = { '⟦EMAIL-1⟧': 'info@numonix.be' }, A = { '⟦IP-1⟧': '192.168.1.2' };
  for (const [map, kept, text, want, rows] of [
    [P, '0475 12 34 56', 'Call 0475 12 34 567 12x now.', 'Call ⟦PHONE-2⟧ 12x now.', { '⟦PHONE-2⟧': '0475 12 34 567' }],
    [P, '0475 12 34 56', 'Call 0475 12 34 567 25th now.', 'Call ⟦PHONE-2⟧ 25th now.', { '⟦PHONE-2⟧': '0475 12 34 567' }],
    [P, '0475 12 34 56', 'Call 0475 12 34 567 10am now.', 'Call ⟦PHONE-2⟧ 10am now.', { '⟦PHONE-2⟧': '0475 12 34 567' }],
    [E, 'info@numonix.be', 'Call info@numonix.be7 12x now.', 'Call ⟦EMAIL-2⟧ 12x now.', { '⟦EMAIL-2⟧': 'info@numonix.be7' }],
    [A, '192.168.1.2', 'Hosts 192.168.1.27 12x ok.', 'Hosts ⟦IP-2⟧ 12x ok.', { '⟦IP-2⟧': '192.168.1.27' }],
  ]) {
    const [out, mk] = await keptAndNot(map, text, kept);
    assert.deepEqual([out, mk], [want, { ...map, ...rows }], `${text}: the longer value is hidden whole`);
  }
  for (const [map, kept, text, want] of [
    [E, 'info@numonix.be', 'Call info@numonix.be7 12 34 56 78 now.', 'Call info@numonix.be⟦NUMBER-1⟧ now.'],
    [P, '0475 12 34 56', 'Call 0475 12 34 567 11 22 33 44 now.', 'Call 0475 12 34 56⟦NUMBER-1⟧ now.'],
    [P, '0475 12 34 56', 'Call 0475 12 34 567 0475 12 34 56x now.', 'Call 0475 12 34 567 0475 12 34 56x now.'],
    [P, '0475 12 34 56', 'Call 0475 12 34 5670475 12 34 567January now.', 'Call 0475 12 34 5670475 12 34 567January now.'],
  ]) {
    const [out, mk, none, m0] = await keptAndNot(map, text, kept);
    assert.equal(out, want, `${text}: cut off from the run after it`);
    assert.deepEqual([out, mk], [none, m0], `${text}: the same as without keep, with the kept value in place of its placeholder`);
  }
});

// A kept company number that an address holds, where that address is cut off by the @ of the address after it, and that
// a longer number holds as well ('els@x.be_780123.456.789-sales-info@numonix.be'): the longer number let the kept value
// go, the pattern of addresses, which comes first, then read the address that is cut off, and the domain of the other
// address went to the cloud model ('Mail ⟦EMAIL-1⟧@numonix.be now.'). A kept value that a hit cut off from a run holds is
// now held, whatever other hit holds it: there the text is masked as without keep.
test('a kept value that a cut-off address holds stays held, also where a longer number holds it too', async () => {
  const C = { '⟦COMPANYNR-1⟧': '0123.456.789' };
  const [out, mk, none, m0] = await keptAndNot(C, 'Mail els@x.be_780123.456.789-sales-info@numonix.be now.', '0123.456.789');
  assert.equal(out, 'Mail ⟦EMAIL-1⟧0123.456.789⟦EMAIL-2⟧ now.');
  assert.deepEqual([out, mk], [none, m0], 'the same as without keep, with the kept value in place of its placeholder');
  const [again] = await keptAndNot(C, 'Mail 0123.456.7890/els@x.be_678780123.456.789-sales-info@numonix.be', '0123.456.789');
  assert.doesNotMatch(again, /numonix/, `the domain of the other address went out: ${again}`);
});

// A kept address with another address glued to it by a dash, a dot or an underscore: the pattern of addresses reads the
// kept address and the front of the other as one address (jan@x.be-info) that ends at the @ of the other. Before, that
// hit counted as an address that holds the kept one: the kept address was hidden in it, the panel got that hit as a
// row, and the domain of the other address went to the cloud model ('Mail ⟦EMAIL-2⟧@numonix.be now.'). A hit that the
// @ of another address follows is the front of that address: the kept address goes as it is, the other is hidden whole.
test('a kept address with another address glued to it goes as it is, and the other address is hidden whole', async () => {
  const E = { '⟦EMAIL-1⟧': 'jan@x.be' };
  for (const glue of ['-', '.', '_']) {
    const [out, mk, none, m0] = await keptAndNot(E, `Mail jan@x.be${glue}info@numonix.be now.`, 'jan@x.be');
    assert.equal(out, 'Mail jan@x.be⟦EMAIL-2⟧ now.', `glued by ${glue}`);
    assert.deepEqual(mk, { ...E, '⟦EMAIL-2⟧': `${glue}info@numonix.be` }, `glued by ${glue}: the rows`);
    assert.deepEqual([out, mk], [none, m0], `glued by ${glue}: the same as without keep, with the kept value in place of its placeholder`);
  }
  // an address that holds the kept one is still hidden whole, from the left and from the right
  assert.deepEqual((await keptAndNot(E, 'Mail sales-jan@x.be now.', 'jan@x.be')).slice(0, 2), ['Mail ⟦EMAIL-2⟧ now.', { ...E, '⟦EMAIL-2⟧': 'sales-jan@x.be' }]);
  const I = { '⟦EMAIL-1⟧': 'info@numonix.be' };
  assert.deepEqual((await keptAndNot(I, 'Mail sales-info@numonix.be now.', 'info@numonix.be')).slice(0, 2), ['Mail ⟦EMAIL-2⟧ now.', { ...I, '⟦EMAIL-2⟧': 'sales-info@numonix.be' }]);
  // the kept address second: the front of the other address before it is hidden, the kept one goes as it is
  assert.deepEqual((await keptAndNot(I, 'Mail jan@x.be-info@numonix.be now.', 'info@numonix.be')).slice(0, 2), ['Mail ⟦EMAIL-2⟧info@numonix.be now.', { ...I, '⟦EMAIL-2⟧': 'jan@x.be-' }]);
});

// A kept address with a phone number glued to it by a dot, an underscore, a dash or nothing: the pattern of addresses
// reads digits and those characters as part of an address, so it reads the last group of the number and the kept address
// as one address ('67.info@numonix.be'), or the kept address and the first group of the number ('info@numonix.be.0475').
// Before, an address that holds the kept one always let it go: that hit was hidden, and the rest of the number, too
// short to be a number on its own, went to the cloud model ('Tel 02 123 45 ⟦EMAIL-2⟧ now.'). A hit that starts or ends
// inside a run of numbers is cut from that run: the number is hidden whole and the kept address goes as it is.
test('a kept address with a phone number glued to it goes as it is, and the phone number is hidden whole', async () => {
  const I = { '⟦EMAIL-1⟧': 'info@numonix.be' };
  for (const glue of ['.', '_', '-', '']) {
    // [text, output, new rows, what must not go out]
    for (const [text, want, rows, never] of [
      [`Tel 02 123 45 67${glue}info@numonix.be now.`, `Tel ⟦PHONE-1⟧${glue}info@numonix.be now.`, { '⟦PHONE-1⟧': '02 123 45 67' }, /123 45|\b67\b/],
      [`Mail info@numonix.be${glue}0475 98 76 54 now.`, `Mail info@numonix.be${glue}⟦PHONE-1⟧ now.`, { '⟦PHONE-1⟧': '0475 98 76 54' }, /98 76 54|0475/],
    ]) {
      const [out, mk, none, m0] = await keptAndNot(I, text, 'info@numonix.be');
      assert.equal(out, want, `${text}: the kept address goes as it is, the number is hidden whole`);
      assert.deepEqual(mk, { ...I, ...rows }, `${text}: one new row, the number alone`);
      assert.deepEqual([out, mk], [none, m0], `${text}: the same as without keep, with the kept value in place of its placeholder`);
      assert.doesNotMatch(out, never, `${text}: part of the number went out`);
    }
  }
  // Digits glued to the address by a letter are no group of the number: the pattern of numbers does not take them even
  // without keep ('Mail info@numonix.bex0475 98 76 54' goes out as it is). The address that holds them is hidden whole,
  // so no more of the number goes out than without keep, also with the kept address in other capitals.
  for (const [text, kept] of [['Mail info@numonix.bex0475 98 76 54 now.', 'info@numonix.be'], ['Mail INFO@NUMONIX.BEx0475 98 76 54 now.', 'info@numonix.be'],
    ['Ids 02 123 45 67xJAn@X.be now.', 'jan@x.be']]) {
    const [out, , none] = await keptAndNot({ '⟦EMAIL-1⟧': kept }, text, kept);
    for (const group of ['0475', '02', '123', '67']) {
      assert.ok(out.split(group).length <= none.split(group).length, `${text}: ${group} goes out with keep, not without: ${out} | ${none}`);
    }
    assert.match(out, /⟦EMAIL-2⟧/, `${text}: the address that holds the kept one is hidden whole`);
  }
});

// Each message masks the earlier ones of the chat again, with the map as it is by then: the phone number glued to the
// kept address is known now, and the text reads 'Tel ⟦PHONE-1⟧.info@numonix.be'. The pattern of addresses reads the dot
// and the kept address as one address, which adds nothing to it but the dot. Before, such an address let the kept one go:
// it was hidden as a new value ('.info@numonix.be') with a row of its own, and so was one after a name the chat hides
// and a dash. An address that adds no letter or digit to the kept one is that address: it goes as it is.
test('a kept address with a dot or a dash after a hidden value goes as it is, also when the next message masks it again', async () => {
  const { masker, maskWith } = await load();
  const keep = new Set(['info@numonix.be']), st = masker();
  const map = { '⟦EMAIL-1⟧': 'info@numonix.be' }, text = 'Tel 02 123 45 67.info@numonix.be now.';
  assert.equal(maskWith(st, map, [], text, keep), 'Tel ⟦PHONE-1⟧.info@numonix.be now.');
  await null;
  assert.equal(maskWith(st, map, [], text, keep), 'Tel ⟦PHONE-1⟧.info@numonix.be now.', 'masked again');
  assert.deepEqual(map, { '⟦EMAIL-1⟧': 'info@numonix.be', '⟦PHONE-1⟧': '02 123 45 67' });
  const named = { '⟦EMAIL-1⟧': 'info@numonix.be', '⟦NAME-1⟧': 'Jan' };
  assert.deepEqual([maskWith(masker(), named, ['Jan'], 'Ask Jan-info@numonix.be now.', keep), named], ['Ask ⟦NAME-1⟧-info@numonix.be now.', { '⟦EMAIL-1⟧': 'info@numonix.be', '⟦NAME-1⟧': 'Jan' }]);
  // an address that adds a letter or a digit is still a longer address, hidden whole
  for (const longer of ['x-info@numonix.be', '.x.info@numonix.be', 'info@numonix.be-x']) {
    const m = { '⟦EMAIL-1⟧': 'info@numonix.be' };
    assert.deepEqual([maskWith(masker(), m, [], `Mail ${longer} now.`, keep), m], ['Mail ⟦EMAIL-2⟧ now.', { '⟦EMAIL-1⟧': 'info@numonix.be', '⟦EMAIL-2⟧': longer }]);
  }
});

// A kept value written in other capitals than the chat knows it: an account number in small letters, an address in
// capitals. The values the chat knows were held in their case exactly, so in other capitals only a pattern could find
// a kept value, and the pattern of account numbers takes capitals only: a kept account number in small letters was
// hidden in part ('Pay be68 ⟦NUMBER-1⟧ ⟦IBAN-2⟧ now.'). An address in capitals with another glued to it was read as
// one address with the front of the other: the kept address was hidden and the domain of the other went out. A kept
// value that is no name is now held in any capitals, as the text writes it. Where a pattern reads more of the text
// than the kept value, running into it or out of it, the text there is masked as it is without keep.
test('a kept value written in other capitals than the chat knows it goes as the text writes it', async () => {
  const { masker, maskWith } = await load();
  const I = { '⟦IBAN-1⟧': 'BE68 5390 0754 7034' }, N = { '⟦IBAN-1⟧': 'NL91 ABNA 0417 1643 00' }, E = { '⟦EMAIL-1⟧': 'jan@x.be' };
  const run = (map, text, kept) => { const m = { ...map }; return [maskWith(masker(), m, [], text, new Set([kept.toLowerCase()])), m]; };
  assert.deepEqual(run(I, 'Pay be68 5390 0754 7034 BE71 0961 2345 6769 now.', 'BE68 5390 0754 7034'),
    ['Pay be68 5390 0754 7034 ⟦IBAN-2⟧ now.', { ...I, '⟦IBAN-2⟧': 'BE71 0961 2345 6769' }]);
  assert.deepEqual(run(N, 'Pay NL91 abna 0417 1643 00 now.', 'NL91 ABNA 0417 1643 00'), ['Pay NL91 abna 0417 1643 00 now.', N]);
  assert.deepEqual(run(E, 'Mail JAN@X.BE-info@numonix.be now.', 'jan@x.be'), ['Mail JAN@X.BE⟦EMAIL-2⟧ now.', { ...E, '⟦EMAIL-2⟧': '-info@numonix.be' }]);
  // a longer address in other capitals that holds the kept one is still hidden whole
  assert.deepEqual(run(E, 'Mail SALES-JAN@X.BE now.', 'jan@x.be'), ['Mail ⟦EMAIL-2⟧ now.', { ...E, '⟦EMAIL-2⟧': 'SALES-JAN@X.BE' }]);
  // a long number that runs out of the kept account number: masked as without keep, so its last groups do not go out
  const text = 'Pay be68 5390 0754 7034 12 34 now.', none = { ...I };
  assert.deepEqual(run(I, text, 'BE68 5390 0754 7034'), [maskWith(masker(), none, [], text), none]);
  assert.doesNotMatch(run(I, text, 'BE68 5390 0754 7034')[0], /12 34/);
});

// The kept address twice in a row in other capitals than the chat knows it, glued, then another address: the pattern of
// addresses reads the first and the front of the second as one address ('JAN@X.BE-JAN'), that runs into the second. Where
// a kept value is written in other capitals no value of the map stands without keep, so such a hit lets it go; but the
// same hit holds the first one and ends at an @, and that stopped the look at the second before it was let go. The second
// was held, and the domain of the other address went to the cloud model ('Mail JAN@X.BE⟦EMAIL-2⟧@numonix.be now.').
test('a kept address written twice in other capitals with another address glued after it lets no part of that address through', async () => {
  const E = { '⟦EMAIL-1⟧': 'jan@x.be' };
  for (const text of ['Mail JAN@X.BE-JAN@X.BE-info@numonix.be now.', 'Mail JAN@X.BE-Jan@X.be-info@numonix.be now.',
    'Mail JAN@X.BE.JAN@X.BE.info@numonix.be now.', 'Mail JAN@X.BE_JAN@X.BE_info@numonix.be now.']) {
    const [out, mk, none, m0] = await keptAndNot(E, text, 'jan@x.be');
    assert.equal(out, 'Mail ⟦EMAIL-2⟧@⟦EMAIL-3⟧ now.', text);
    assert.doesNotMatch(out, /numonix/, `${text}: the domain of the other address went out`);
    assert.deepEqual([out, mk], [none, m0], `${text}: the same as without keep`);
  }
  // written as the chat knows it, the kept address goes as it is both times, and the other address is hidden whole
  const [out, mk, none, m0] = await keptAndNot(E, 'Mail jan@x.be-jan@x.be-info@numonix.be now.', 'jan@x.be');
  assert.deepEqual([out, mk], ['Mail jan@x.be-jan@x.be⟦EMAIL-2⟧ now.', { ...E, '⟦EMAIL-2⟧': '-info@numonix.be' }]);
  assert.deepEqual([out, mk], [none, m0], 'the same as without keep, with the kept value in place of its placeholder');
});

// What a kept value holds is decided in time linear in the text, also with many kept values and many words in it.
test('a text with many kept values and many longer values is masked in time linear in its length', async () => {
  const { masker, maskWith } = await load();
  const chat = n => {
    const map = {}, words = [], kept = new Set(), parts = [];
    for (let i = 0; i < n; i++) {
      const first = `Persoon${i}`; map[`⟦NAME-${i + 1}⟧`] = first; kept.add(first.toLowerCase()); words.push(first, `${first} Achternaam${i}`);
      parts.push(`${first} ${first} Achternaam${i} and ${first}.`);
    }
    return { map, words, kept, text: parts.join(' ') };
  };
  const timed = n => {
    let best = Infinity, out;
    for (let k = 0; k < 3; k++) {
      const { map, words, kept, text } = chat(n), st = masker(), t0 = process.hrtime.bigint();
      out = maskWith(st, map, words, text, kept);
      best = Math.min(best, Number(process.hrtime.bigint() - t0) / 1e6);
    }
    return { ms: best, out };
  };
  const { ms: two, out } = timed(2000), { ms: four } = timed(4000);
  assert.ok(/^Persoon0 ⟦NAME-\d+⟧ and Persoon0\. Persoon1 ⟦NAME-\d+⟧ and Persoon1\. /.test(out), out.slice(0, 120));
  assert.ok(!out.includes('Achternaam'), `a full name went out whole: ${(out.match(/\S+ Achternaam\d+/) || [''])[0]}`);
  assert.ok(two < 1500, `2000 kept values took ${two.toFixed(0)} ms`);
  assert.ok(four < 3 * Math.max(two, 20), `4000 kept values took ${four.toFixed(0)} ms, 2000 took ${two.toFixed(0)} ms`);
});

// A word whose capitals the browser folds otherwise than letter by letter (a Greek name that ends in ς, written in
// capitals) is looked up in the list of words: once for each way it is written, not once for each place it stands.
// Before, each place made a pattern of every word of the chat again, so the time grew with places times words.
test('a word whose capitals fold otherwise is looked up once for each way it is written', async () => {
  const { masker, maskWith } = await load();
  const words = [...Array.from({ length: 2000 }, (_, i) => `Persoon${String.fromCharCode(65 + (i % 26))}${i}`), 'Νίκος'];
  const text = Array.from({ length: 400 }, () => 'ΝΊΚΟΣ').join(' en ') + ' and Νίκος.';
  const Real = RegExp; let made = 0;
  globalThis.RegExp = new Proxy(Real, { construct: (t, a, nt) => { made++; return Reflect.construct(t, a, nt); } });
  let out;
  try { out = maskWith(masker(), {}, words, text); } finally { globalThis.RegExp = Real; }
  assert.equal(out, Array.from({ length: 400 }, () => '⟦NAME-1⟧').join(' en ') + ' and ⟦NAME-1⟧.');
  assert.ok(made < 2 * words.length, `${made} patterns were made for ${words.length} words`);
});

// The rows of the panel of what a chat hides (features/mask.js openMaskPanel), from its map and what it keeps.
test('the panel lists a row per value, by kind and then by number, and says which are sent as they are', async () => {
  const { hiddenRows } = await load();
  const map = { '⟦EMAIL-2⟧': 'els@x.be', '⟦NAME-10⟧': 'Tom Maes', '⟦PHONE-1⟧': '0475 12 34 56', '⟦NAME-2⟧': 'Sofie', '⟦EMAIL-1⟧': 'jan@x.be',
    '⟦IBAN-1⟧': 'BE68 5390 0754 7034', '⟦NAME-3⟧': '⟦NAME-3⟧', '⟦ORG-1⟧': 'Acme NV', '⟦ZIP-1⟧': '1000', '⟦IP-1⟧': '10.0.0.1',
    '⟦NAME-4⟧': '', odd: 'x' };
  assert.deepEqual(hiddenRows(map, new Set(['sofie', 'jan@x.be'])).map(r => [r.ph, r.real, r.kept]), [
    ['⟦NAME-2⟧', 'Sofie', true], ['⟦NAME-10⟧', 'Tom Maes', false], ['⟦ORG-1⟧', 'Acme NV', false],
    ['⟦EMAIL-1⟧', 'jan@x.be', true], ['⟦EMAIL-2⟧', 'els@x.be', false], ['⟦PHONE-1⟧', '0475 12 34 56', false],
    ['⟦IBAN-1⟧', 'BE68 5390 0754 7034', false], ['⟦IP-1⟧', '10.0.0.1', false], ['⟦ZIP-1⟧', '1000', false]]);
  // a placeholder that stands for itself (an export keeps one whose value the chat does not name) hides nothing
  assert.deepEqual(hiddenRows({ '⟦NAME-1⟧': '⟦NAME-1⟧' }), []);
  assert.deepEqual(hiddenRows(undefined), []);
});

// What the panel of a chat shows of the last request it sent under the mask (features/mask.js openMaskPanel, What the
// model received): each message as its role and its text, in the shape each request format gives it (chat/formats:
// anthropic's blocks, the parts of chat/completions, the input of responses), a picture or a file as its name in
// brackets and never its data, and of a large request the last 20 messages with how many came before.
test('a request is shown as its messages, each as its role and text, with pictures and files by their name only', async () => {
  const { sentView } = await load();
  const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB', url = 'data:image/png;base64,' + data;
  // anthropic: blocks; a picture there has no name left, a document may have a title
  const anthropic = [
    { role: 'user', content: [{ type: 'text', text: 'Look, ⟦NAME-1⟧.' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data } }, { type: 'document', source: { type: 'base64', data }, title: 'lease.pdf' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Seen it.' }] }];
  assert.deepEqual(sentView(anthropic), { before: 0, messages: [{ role: 'user', text: 'Look, ⟦NAME-1⟧.\n\n[picture]\n\n[lease.pdf]' }, { role: 'assistant', text: 'Seen it.' }] });
  // chat/completions: a text on its own, or parts; a file by its file name
  const completions = [
    { role: 'user', content: [{ type: 'text', text: 'Hi ⟦EMAIL-1⟧' }, { type: 'image_url', image_url: { url } }, { type: 'file', file: { filename: 'notes.pdf', file_data: url } }] },
    { role: 'assistant', content: 'Hello.' }, { role: 'user', content: 'Plain text' }];
  assert.deepEqual(sentView(completions).messages, [{ role: 'user', text: 'Hi ⟦EMAIL-1⟧\n\n[picture]\n\n[notes.pdf]' }, { role: 'assistant', text: 'Hello.' }, { role: 'user', text: 'Plain text' }]);
  // responses: input and output texts, a file by its file name
  const responses = [
    { role: 'user', content: [{ type: 'input_text', text: 'Hi' }, { type: 'input_image', image_url: url }, { type: 'input_file', filename: 'b.pdf', file_data: url }] },
    { role: 'assistant', content: [{ type: 'output_text', text: 'Yes.' }] }];
  assert.deepEqual(sentView(responses).messages, [{ role: 'user', text: 'Hi\n\n[picture]\n\n[b.pdf]' }, { role: 'assistant', text: 'Yes.' }]);
  // nothing of what a picture or a file holds
  assert.doesNotMatch(JSON.stringify([anthropic, completions, responses].map(r => sentView(r))), /iVBOR|base64/);
  // a large request: its last 20 messages, and how many came before
  const many = Array.from({ length: 23 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'm' + (i + 1) }));
  const v = sentView(many);
  assert.equal(v.before, 3);
  assert.deepEqual([v.messages.length, v.messages[0], v.messages[19]], [20, { role: 'assistant', text: 'm4' }, { role: 'user', text: 'm23' }]);
  assert.deepEqual(sentView(many.slice(0, 20)).before, 0);
  assert.deepEqual(sentView(undefined), { before: 0, messages: [] });
});
