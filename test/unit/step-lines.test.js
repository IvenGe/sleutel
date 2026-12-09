'use strict';
// The line above the steps of a reply (web/app/ui/step-lines.js): what a finished reply did, and what a reply in
// the making is doing, checked without a browser.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'ui', 'step-lines.js')));
const think = (done = true) => ({ t: 'think', text: 'Hm.', done });
const search = (done = true) => ({ t: 'search', query: 'trees', done });
const tool = (done = true) => ({ t: 'tool', name: 'lookup', done });
const cmd = (more = {}) => ({ t: 'cmd', command: 'ls', done: true, ...more });
const agent = (who, round) => ({ t: 'agent', who, label: who, round, done: true });
const route = (label, done = true) => ({ t: 'route', label, done });

test('summary: one kind of step, in the singular and in the plural', async () => {
  const { summary } = await load();
  assert.strictEqual(summary([think()]), 'Thought it through');
  assert.strictEqual(summary([think(), think()]), 'Thought it through');
  assert.strictEqual(summary([search()]), 'Searched the web');
  assert.strictEqual(summary([search(), search(), search()]), 'Searched the web 3 times');
  assert.strictEqual(summary([tool()]), 'Used 1 tool');
  assert.strictEqual(summary([tool(), tool()]), 'Used 2 tools');
  assert.strictEqual(summary([cmd()]), 'Ran 1 command');
  assert.strictEqual(summary([cmd(), cmd()]), 'Ran 2 commands');
});

test('summary: a skipped command is counted apart from the ones that ran', async () => {
  const { summary } = await load();
  assert.strictEqual(summary([cmd(), cmd({ skipped: true })]), 'Ran 1 command, skipped 1');
  assert.strictEqual(summary([cmd({ skipped: true }), cmd(), cmd(), cmd({ skipped: true })]), 'Ran 2 commands, skipped 2');
  assert.strictEqual(summary([cmd({ error: 'Command failed' }), cmd({ skipped: true })]), 'Ran 1 command, skipped 1', 'a command that failed was still run');
  assert.strictEqual(summary([think(), cmd({ skipped: true }), cmd()]), 'Ran 1 command, skipped 1, thought it through');
});

test('summary: a reply whose only command was skipped does not say that it ran one', async () => {
  const { summary } = await load();
  assert.strictEqual(summary([cmd({ skipped: true })]), 'Skipped 1 command');
  assert.strictEqual(summary([cmd({ skipped: true }), cmd({ skipped: true })]), 'Skipped 2 commands');
  assert.strictEqual(summary([search(), cmd({ skipped: true })]), 'Searched the web, skipped 1 command', 'not the first part: no capital');
});

test('summary: the parts come in a fixed order, whatever the order of the steps, and only the first has a capital', async () => {
  const { summary } = await load();
  assert.strictEqual(summary([think(), cmd(), tool(), search()]), 'Searched the web, used 1 tool, ran 1 command, thought it through');
  assert.strictEqual(summary([think(), cmd()]), 'Ran 1 command, thought it through');
  assert.strictEqual(summary([route('Answered on your computer'), think(), search()]), 'Answered on your computer, searched the web, thought it through');
});

test('summary: agents are counted by who spoke, and the rounds are named from the second on', async () => {
  const { summary } = await load();
  assert.strictEqual(summary([agent('Critic', 1), agent('Builder', 1)]), '2 agents discussed');
  assert.strictEqual(summary([agent('Critic', 1), agent('Builder', 1), agent('Critic', 2), agent('Builder', 3)]), '2 agents discussed in 3 rounds');
  assert.strictEqual(summary([agent('Critic')]), '1 agents discussed', 'the word stays in the plural for one agent, as it always did');
  assert.strictEqual(summary([agent('Critic', 2), think()]), '1 agents discussed in 2 rounds, thought it through');
});

test('summary: the model the router chose is named once it is chosen, and not when agents discussed', async () => {
  const { summary } = await load();
  assert.strictEqual(summary([route('Sent to Claude Sonnet 5')]), 'Sent to Claude Sonnet 5');
  assert.strictEqual(summary([route('Choosing a model', false), think()]), 'Thought it through', 'a choice that is not made yet says nothing');
  assert.strictEqual(summary([route('Sent to Claude Sonnet 5'), agent('Critic', 1)]), '1 agents discussed');
  assert.strictEqual(summary([route('First choice'), route('Second choice')]), 'First choice', 'the first route step speaks for all');
  assert.strictEqual(summary([route(''), think()]), 'Thought it through');
});

test('summary: a step of a kind that is not known adds nothing', async () => {
  const { summary } = await load();
  assert.strictEqual(summary([{ t: 'mystery', done: true }]), '');
  assert.strictEqual(summary([{ t: 'mystery', done: true }, think()]), 'Thought it through');
  assert.strictEqual(summary([{ t: 'constructor' }, { done: true }]), '');
  assert.strictEqual(summary([]), '');
});

test('liveLabel: what the last step is doing', async () => {
  const { liveLabel } = await load();
  assert.strictEqual(liveLabel([think(false)]), 'Thinking…');
  assert.strictEqual(liveLabel([think(), search(false)]), 'Searching the web…');
  assert.strictEqual(liveLabel([tool(false)]), 'Using a tool…');
  assert.strictEqual(liveLabel([cmd({ done: false })]), 'Running a command…');
  assert.strictEqual(liveLabel([agent('Critic', 1)]), 'Agents discussing…', 'agents count as busy even when their step is done');
  assert.strictEqual(liveLabel([{ t: 'agent', who: 'Critic', done: false }]), 'Agents discussing…');
});

test('liveLabel: between two steps, and for a step that has nothing to say, the reply is working', async () => {
  const { liveLabel } = await load();
  for (const done of [think(), search(), tool(), cmd()]) assert.strictEqual(liveLabel([done]), 'Working…');
  assert.strictEqual(liveLabel([think(false), search()]), 'Working…', 'only the last step counts');
  assert.strictEqual(liveLabel([route('Choosing a model', false)]), 'Working…');
  assert.strictEqual(liveLabel([{ t: 'mystery', done: false }]), 'Working…');
  assert.strictEqual(liveLabel([{ t: 'constructor' }]), 'Working…');
  assert.strictEqual(liveLabel([]), 'Working…');
});

test('liveLabel: a command that waits keeps the whole reply waiting, whatever the last step is', async () => {
  const { liveLabel } = await load();
  assert.strictEqual(liveLabel([cmd({ ask: true, done: false })]), 'Waiting for your OK…');
  assert.strictEqual(liveLabel([cmd({ ask: true, done: false }), think(false)]), 'Waiting for your OK…');
  assert.strictEqual(liveLabel([cmd({ wait: 'Getting the image…', done: false })]), 'Setting up the environment…');
  assert.strictEqual(liveLabel([cmd({ wait: 'Getting the image…', done: false }), cmd({ ask: true, done: false })]), 'Waiting for your OK…', 'a question comes before a wait');
  assert.strictEqual(liveLabel([cmd({ ask: true }), cmd({ wait: 'Getting the image…' }), think(false)]), 'Thinking…', 'a command that is done holds nothing up');
  assert.strictEqual(liveLabel([{ t: 'tool', ask: true, wait: 'x', done: false }]), 'Using a tool…', 'only commands ask and wait');
});
