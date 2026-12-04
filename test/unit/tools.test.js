'use strict';
// The tools the page runs for the model (web/app/chat/tools.js), checked without a browser with two tools of the
// test's own making: which ones a reply offers, what the system text says of them, how a call is shown, and the
// rounds of calls with their limit.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');

const APP = path.join(__dirname, '..', '..', 'web', 'app');
const load = () => import(pathToFileURL(path.join(APP, 'chat/tools.js')));

// A tool that runs commands and one that looks up words; each writes down what it is asked to do.
function kit({ commands = true, words = true, hint = 'You can run commands.', wordHint = '' } = {}) {
  const ran = [];
  const command = { name: 'run_command', description: 'Runs a command.', parameters: { type: 'object' },
    available: () => commands, hint: () => hint, look: () => ({ t: 'cmd', command: '' }),
    show: (turn, st, input) => { st.command = turn.reveal(String(input.command || '')); },
    run: async (turn, call) => { ran.push(`run ${call.input.command}`); return `ran ${call.input.command}`; },
    rounds: 2, overLimit: 'Not run: too many rounds.' };
  const lookup = { name: 'look_up', description: 'Looks up a word.', parameters: { type: 'object' },
    available: () => words, hint: () => wordHint, look: () => ({ t: 'word', word: '' }),
    show: (turn, st, input) => { st.t = 'word'; st.word = input.word; },
    run: (turn, call) => { ran.push(`look up ${call.input.word}`); return `${call.input.word}: a word`; },
    rounds: 5, overLimit: 'Not looked up: too many rounds.' };
  const turn = { options: {}, tools: [], reveal: t => t.replace('⟦NAME-1⟧', 'Jan') };
  return { command, lookup, turn, ran };
}
const call = (name, input, st = {}) => ({ id: name + '-1', name, input, st });

test('a reply offers the tools that are available, in the order of the list, and their hints end the system text', async () => {
  const { setTools, offerTools } = await load(), k = kit({ wordHint: 'You can look up words.' });
  setTools([k.command, k.lookup]);
  assert.equal(offerTools(k.turn, 'Be brief.'), 'Be brief.\n\nYou can run commands.\n\nYou can look up words.');
  assert.deepEqual(k.turn.tools, [k.command, k.lookup]);
  const off = kit({ commands: false });
  setTools([off.command, off.lookup]);
  assert.equal(offerTools(off.turn, 'Be brief.'), 'Be brief.', 'a tool without a hint adds nothing to the text');
  assert.deepEqual(off.turn.tools, [off.lookup]);
  const none = kit();
  none.turn.options.noTools = true;
  setTools([none.command, none.lookup]);
  assert.equal(offerTools(none.turn, ''), '');
  assert.deepEqual(none.turn.tools, []);
});

test('a hint that has to wait makes the step wait; one that does not, does not', async () => {
  const { setTools, offerTools } = await load(), { waits } = await import(pathToFileURL(path.join(APP, 'chat/turn.js')));
  const k = kit({ hint: 'Commands, as the server says.' });
  k.command.hint = () => new Promise(r => setTimeout(() => r('Commands, as the server says.'), 5));
  setTools([k.command, k.lookup]);
  const r = offerTools(k.turn, 'Be brief.');
  assert.ok(waits(r));
  assert.equal(await r, 'Be brief.\n\nCommands, as the server says.');
  const quick = kit();
  setTools([quick.command]);
  assert.equal(typeof offerTools(quick.turn, ''), 'string');
});

test('a call is shown by the tool it names; before the name is known, and for a name no tool has, by the first tool offered', async () => {
  const { setTools, offerTools, callStep, showCall } = await load(), k = kit();
  setTools([k.command, k.lookup]);
  offerTools(k.turn, '');
  assert.deepEqual(callStep(k.turn, 'look_up'), { t: 'word', word: '' });
  assert.deepEqual(callStep(k.turn), { t: 'cmd', command: '' });
  assert.deepEqual(callStep(k.turn, 'make_coffee'), { t: 'cmd', command: '' });
  const st = callStep(k.turn);
  showCall(k.turn, st, { command: 'echo ⟦NAME-1⟧' }, 'run_command');
  assert.deepEqual(st, { t: 'cmd', command: 'echo Jan' }, 'shown with the real values');
  const word = callStep(k.turn);
  showCall(k.turn, word, { word: 'sleutel' }, 'look_up');
  assert.equal(JSON.stringify(word), '{"t":"word","command":"","word":"sleutel"}', 'the tool that was named shows the call after all');
  // With nothing offered (the model calls a tool all the same), the first tool there is shows it.
  const bare = kit({ commands: false, words: false });
  setTools([bare.command, bare.lookup]);
  offerTools(bare.turn, '');
  assert.deepEqual(callStep(bare.turn, 'look_up'), { t: 'cmd', command: '' });
  setTools([]);
  assert.deepEqual(callStep(bare.turn), { t: 'tool', server: '', name: '', input: '' });
});

test('the calls of a round run one after the other, each by the tool it names, and a name no tool has is answered as such', async () => {
  const { setTools, offerTools, runCalls } = await load(), k = kit();
  setTools([k.command, k.lookup]);
  offerTools(k.turn, '');
  const odd = call('make_coffee', {}, { t: 'cmd', command: '' });
  const { results, stop } = await runCalls(k.turn, [call('run_command', { command: 'ls' }), call('look_up', { word: 'key' }), odd], 1);
  assert.deepEqual(results, ['ran ls', 'key: a word', 'Unknown tool: make_coffee']);
  assert.equal(stop, false);
  assert.deepEqual(k.ran, ['run ls', 'look up key']);
  assert.equal(JSON.stringify(odd.st), '{"t":"cmd","command":"","done":true,"error":"Unknown tool"}', 'its step says so, in the order of keys it always had');
});

test('past the limit of its tool a call is not run, and a model that calls once more after that is not asked again', async () => {
  const { setTools, offerTools, runCalls } = await load(), k = kit();
  setTools([k.command, k.lookup]);
  offerTools(k.turn, '');
  const round = n => runCalls(k.turn, [call('run_command', { command: `round ${n}` }), call('look_up', { word: `w${n}` }), call('make_coffee', {})], n);
  assert.deepEqual(await round(2), { results: ['ran round 2', 'w2: a word', 'Unknown tool: make_coffee'], stop: false });
  assert.deepEqual(await round(3), { results: ['Not run: too many rounds.', 'w3: a word', 'Not run: too many rounds.'], stop: false },
    'a name no tool has counts against the first tool offered');
  assert.deepEqual(await round(4), { results: ['Not run: too many rounds.', 'w4: a word', 'Not run: too many rounds.'], stop: true });
  assert.deepEqual(k.ran, ['run round 2', 'look up w2', 'look up w3', 'look up w4']);
});
