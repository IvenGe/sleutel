'use strict';
// How the privacy mask reads the answers of the local model and finds a name in a text however it is written
// (web/app/features/mask-rules.js), checked without a browser.
//   node --test test/unit/mask-names.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'features', 'mask-rules.js')));

/* ---- the lists in an answer ---- */

test('a JSON array of strings is read as it is', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('["Sofie Janssens"]'), { names: ['Sofie Janssens'], cut: false, loose: false });
  assert.deepEqual(listIn('[]'), { names: [], cut: false, loose: false });
  assert.deepEqual(listIn('Sure: ["Sofie Janssens", "Tom Maes"]'), { names: ['Sofie Janssens', 'Tom Maes'], cut: false, loose: false });
});

test('a list in single quotes, as Python writes one, is read', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn("['Sofie Janssens']"), { names: ['Sofie Janssens'], cut: false, loose: false });
  assert.deepEqual(listIn("['Sofie Janssens', \"Sinéad O'Brien\", 'Tom Maes',]").names, ['Sofie Janssens', "Sinéad O'Brien", 'Tom Maes']);
});

test('an array of objects is read by the name, value, text or entity of each', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('[{"name": "Sofie Janssens", "type": "person"}]'), { names: ['Sofie Janssens'], cut: false, loose: true });
  assert.deepEqual(listIn('[{"type": "person", "value": "Tom Maes"}, {"entity": "Bakkerij De Molen", "label": "ORG"}, {"text": "Els Peeters", "aliases": ["Els"]}]').names,
    ['Tom Maes', 'Bakkerij De Molen', 'Els Peeters']);
  assert.deepEqual(listIn("[{'name': 'Sofie Janssens', 'type': 'person'}]").names, ['Sofie Janssens']);
  assert.deepEqual(listIn('{"people": ["Sofie Janssens"], "companies": ["Bakkerij De Molen"]}').names, ['Sofie Janssens', 'Bakkerij De Molen']);
  assert.deepEqual(listIn('[Sofie Janssens, Tom Maes]'), { names: ['Sofie Janssens', 'Tom Maes'], cut: false, loose: true });
  // a list of numbers names nothing
  assert.equal(listIn('[1, 2, 3]'), null);
});

test('an array cut off at the end gives its complete items, and says it is cut', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('["Sofie Janssens", "Tom Peeters", "Els Pe'), { names: ['Sofie Janssens', 'Tom Peeters'], cut: true, loose: false });
  assert.deepEqual(listIn('["Sofie Janssens", "Tom Peeters"'), { names: ['Sofie Janssens', 'Tom Peeters'], cut: true, loose: false });
  assert.deepEqual(listIn('["Sofie Jans'), { names: [], cut: true, loose: false });
  assert.deepEqual(listIn('[{"name": "Sofie Janssens", "type": "person"}, {"name": "Tom'), { names: ['Sofie Janssens'], cut: true, loose: true });
  assert.deepEqual(listIn('[Sofie Janssens, Tom Ma'), { names: ['Sofie Janssens'], cut: true, loose: true });
});

test('without any [...], the lines of a bulleted or numbered list are read, but not one that says there are none', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('- Sofie Janssens\n- Tom Peeters'), { names: ['Sofie Janssens', 'Tom Peeters'], cut: false, loose: true });
  assert.deepEqual(listIn('1. Sofie Janssens'), { names: ['Sofie Janssens'], cut: false, loose: true });
  assert.deepEqual(listIn('The names in the text:\n* **Sofie Janssens** – a person\n2) Bakkerij De Molen').names, ['Sofie Janssens', 'Bakkerij De Molen']);
  assert.equal(listIn('None.'), null);
  assert.equal(listIn('- None\n- n/a'), null);
  assert.equal(listIn('1. No names'), null);
});

test('a list in the thinking before the answer is not read, only the one after it', async () => {
  const { listIn } = await load();
  assert.deepEqual(listIn('<think>Is it ["Tom Maes"]? No, he is not in the text.\n- Tom Maes</think>["Sofie Janssens"]').names, ['Sofie Janssens']);
  assert.equal(listIn('<think>Let me look at ["Tom Maes"] first'), null);
});

test('an answer with no list in it gives nothing', async () => {
  const { listIn } = await load();
  assert.equal(listIn('Sorry, I cannot help.'), null);
  assert.equal(listIn(''), null);
  assert.equal(listIn(undefined), null);
});

/* ---- an answer in words ---- */

test('an answer in words that there are no names says none, unless it names someone after all', async () => {
  const { saysNone, phrasesIn } = await load();
  assert.equal(saysNone('There are no personal names in this text.'), true);
  assert.equal(saysNone('None.'), true);
  assert.equal(saysNone('Sorry, I cannot help with listing personal data.'), false);
  // a model that answers in sentences: the names it gives in them, not the word a sentence starts with
  assert.deepEqual(phrasesIn('The names are: Sofie Janssens. There are no other names.'), ['Sofie Janssens']);
  assert.deepEqual(phrasesIn('There are no personal names in this text.'), []);
  assert.deepEqual(phrasesIn('No names here, I only see Bakkerij De Molen and JSON.'), ['Bakkerij De Molen']);
});

/* ---- a name as the text writes it ---- */

test('a name is found as the text writes it, with or without the marks on its letters', async () => {
  const { writtenAs } = await load();
  assert.deepEqual(writtenAs('Mail Zoë Lefèvre today', 'Zoe Lefevre'), ['Zoë Lefèvre']);
  assert.deepEqual(writtenAs('Łukasz called twice.', 'Lukasz'), ['Łukasz']);
  assert.deepEqual(writtenAs('The office is in the Lange Straße.', 'Strasse'), ['Straße']);
  assert.deepEqual(writtenAs('Write to Jürgen Weiß.', 'Jurgen Weiss'), ['Jürgen Weiß']);
  // the other way round: the local model writes the marks, the text does not
  assert.deepEqual(writtenAs('Mail Zoe Lefevre today', 'Zoë Lefèvre'), ['Zoe Lefevre']);
  // a letter written as a letter and a mark of its own
  assert.deepEqual(writtenAs('Mail Zoe\u0308 Lefe\u0300vre today', 'Zoe Lefevre'), ['Zoe\u0308 Lefe\u0300vre']);
});

test('a name is found with other characters between its letters, as round 3 found it', async () => {
  const { writtenAs } = await load();
  assert.deepEqual(writtenAs('IMG_Sofie_Janssens.png', 'Sofie Janssens'), ['Sofie_Janssens']);
  assert.deepEqual(writtenAs('Write to Sinéad O’Brien.', "Sinéad O'Brien"), ['Sinéad O’Brien']);
  assert.deepEqual(writtenAs('Write to Sofie Jans\u00adsens.', 'Sofie Janssens'), ['Sofie Jans\u00adsens']);
  assert.deepEqual(writtenAs('chaired by Tom Mer-\ntens, who', 'Tom Mertens'), ['Tom Mer-\ntens']);
  assert.deepEqual(writtenAs('SOFIE JANSSENS and sofie janssens', 'Sofie Janssens'), ['SOFIE JANSSENS', 'sofie janssens']);
  // a whole word only, and not with more than three other characters between two letters
  assert.deepEqual(writtenAs('Sofie Janssensstraat', 'Sofie Janssens'), []);
  assert.deepEqual(writtenAs('Sofie ---- Janssens', 'Sofie Janssens'), []);
  assert.deepEqual(writtenAs('x', 'x'), []);
});

/* ---- the surname on its own ---- */

test('the surname of a full name is hidden too where it stands alone', async () => {
  const { alsoSurnames } = await load();
  assert.deepEqual(alsoSurnames(['Sofie Janssens'], 'Sofie Janssens moved in next door. Janssens has a dog.'), ['Janssens']);
  // the local model gave the name in small letters: the surname as the text writes it
  assert.deepEqual(alsoSurnames(['sofie janssens'], 'Sofie Janssens moved in next door. Janssens has a dog.'), ['Janssens']);
  assert.deepEqual(alsoSurnames(['Jan De Smet'], 'Jan De Smet chairs. Ask Smet first.'), ['Smet']);
});

test('no surname is added for a company form, a short or small word, or one that stands only in the full name', async () => {
  const { alsoSurnames } = await load();
  assert.deepEqual(alsoSurnames(['Acme Holding NV'], 'Acme Holding NV signed. NV is the form of the company.'), []);
  assert.deepEqual(alsoSurnames(['Acme Ltd', 'Bakkerij Peeters BVBA'], 'Acme Ltd and Bakkerij Peeters BVBA signed. Ltd and BVBA are forms.'), []);
  assert.deepEqual(alsoSurnames(['Sofie Janssens'], 'Sofie Janssens moved in. Sofie Janssens has a dog.'), []);
  assert.deepEqual(alsoSurnames(['Anna Li'], 'Anna Li moved in. Li has a dog.'), []);
  assert.deepEqual(alsoSurnames(['Tom de rover'], 'Tom de rover moved in. The rover has a dog.'), []);
  assert.deepEqual(alsoSurnames(['Sofie'], 'Sofie moved in. Sofie has a dog.'), []);
  // a surname that is listed already is not given again
  assert.deepEqual(alsoSurnames(['Sofie Janssens', 'Janssens'], 'Sofie Janssens moved in. Janssens has a dog.'), []);
});
