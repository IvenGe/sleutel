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
const cmd = (more = {}) => ({ t: 'cmd', command: 'ls', done: true, exit: 0, ...more });
const agent = (who, round) => ({ t: 'agent', who, label: who, round, done: true });
// An agent step of today: its place among the agents and the number of rounds; done with an answer unless more says otherwise.
const PANEL = ['Analyst', 'Critic', 'Pragmatist'];
const seat = (who, round, rounds, more = {}) => ({ t: 'agent', who, idx: PANEL.indexOf(who) + 1, round, rounds, model: 'Claude Sonnet 5', place: 'Anthropic', text: `${who} says.`, done: true, ...more });
const final = (done = false) => ({ t: 'agent-final', model: 'Claude Sonnet 5', place: 'Anthropic', done });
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

test('summary: a command that was stopped, or never run because the reply ended first, is not counted as run', async () => {
  const { summary } = await load();
  const stopped = cmd({ exit: undefined, stopped: true }), never = cmd({ exit: undefined });
  assert.strictEqual(summary([stopped]), 'Stopped 1 command');
  assert.strictEqual(summary([never, never]), 'Did not run 2 commands');
  assert.strictEqual(summary([stopped, never]), 'Stopped 1 command, did not run 1');
  assert.strictEqual(summary([cmd(), stopped, never, cmd({ skipped: true })]), 'Ran 1 command, stopped 1, did not run 1, skipped 1');
  assert.strictEqual(summary([search(), never, cmd({ skipped: true })]), 'Searched the web, did not run 1 command, skipped 1', 'not the first part: no capital');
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
  assert.strictEqual(summary([agent('Critic')]), '1 agent discussed', 'one agent in the singular');
  assert.strictEqual(summary([agent('Critic', 2), think()]), '1 agent discussed in 2 rounds, thought it through');
  // the steps of today read the same, and the final answer adds nothing to the line
  const two = [1, 2].flatMap(r => PANEL.map(who => seat(who, r, 2)));
  assert.strictEqual(summary([...two, final(true)]), '3 agents discussed in 2 rounds');
  assert.strictEqual(summary([...PANEL.map(who => seat(who, 1, 1)), final(true), search()]), '3 agents discussed, searched the web');
});

test('summary: a failed agent and a stop are counted', async () => {
  const { summary } = await load();
  const failed = { failed: "Anthropic's API had a problem.", text: '' };
  assert.strictEqual(summary([seat('Analyst', 1, 2), seat('Critic', 1, 2, failed), seat('Pragmatist', 1, 2), seat('Analyst', 2, 2), seat('Critic', 2, 2, failed), seat('Pragmatist', 2, 2), final(true)]),
    '3 agents discussed in 2 rounds, 1 could not answer');
  assert.strictEqual(summary([seat('Analyst', 1, 2), seat('Critic', 1, 2, failed), seat('Pragmatist', 1, 2), seat('Analyst', 2, 2), seat('Critic', 2, 2), seat('Pragmatist', 2, 2)]),
    '3 agents discussed in 2 rounds, 1 could not answer', 'an agent that failed once is counted once');
  assert.strictEqual(summary(PANEL.map(who => seat(who, 1, 2, failed)).concat(final(true))), 'The agents could not answer');
  const stop = { stopped: true, text: '' };
  assert.strictEqual(summary([seat('Analyst', 1, 2), seat('Critic', 1, 2, stop), seat('Pragmatist', 1, 2, stop)]), 'Stopped in round 1: 1 of 3 agents answered');
  assert.strictEqual(summary([...PANEL.map(who => seat(who, 1, 2)), seat('Analyst', 2, 2, stop), seat('Critic', 2, 2), seat('Pragmatist', 2, 2, stop)]), 'Stopped in round 2: 1 of 3 agents answered');
  assert.strictEqual(summary([...PANEL.map(who => seat(who, 1, 2, stop)), think()]), 'Stopped in round 1: 0 of 3 agents answered, thought it through');
});

test('summary: the model the router chose is named once it is chosen, and not when agents discussed', async () => {
  const { summary } = await load();
  assert.strictEqual(summary([route('Sent to Claude Sonnet 5')]), 'Sent to Claude Sonnet 5');
  assert.strictEqual(summary([route('Choosing a model', false), think()]), 'Thought it through', 'a choice that is not made yet says nothing');
  assert.strictEqual(summary([route('Sent to Claude Sonnet 5'), agent('Critic', 1)]), '1 agent discussed');
  assert.strictEqual(summary([route('First choice'), route('Second choice')]), 'First choice', 'the first route step speaks for all');
  assert.strictEqual(summary([route(''), think()]), 'Thought it through');
});

test('summary: when the local model could not read all that went out, the line says so, also when the steps are folded', async () => {
  const { summary } = await load();
  const mask = (label, reason) => ({ t: 'route', label, reason, done: true });
  assert.strictEqual(summary([mask('Nothing private found to mask', 'your local model was too slow, so only the built-in patterns were used')]),
    'Nothing private found to mask (your local model was too slow)');
  assert.strictEqual(summary([mask('Masked 2 private values', '1 new, your local model gave an error, so the built-in patterns covered the rest')]),
    'Masked 2 private values (your local model gave an error)');
  assert.strictEqual(summary([mask('Masked 1 private value', '1 new')]), 'Masked 1 private value', 'all was read: nothing more to say');
  assert.strictEqual(summary([{ ...mask('Masking private values', 'your local model looks for names'), stopped: true }]), 'Masking private values', 'stopped while it read: no reason why it did not');
  // after the step of the router, and when agents discussed, the step about the mask says it all the same
  assert.strictEqual(summary([route('Sent to Claude Sonnet 5'), mask('Nothing private found to mask', 'your local model gave no usable answer, so only the built-in patterns were used')]),
    'Sent to Claude Sonnet 5, nothing private found to mask (your local model gave no usable answer)');
  assert.strictEqual(summary([mask('Nothing private found to mask', 'your local model could not be reached, so only the built-in patterns were used'), agent('Critic', 1)]),
    '1 agent discussed, nothing private found to mask (your local model could not be reached)');
});

// Without a local model that looks for names (none set up, or spotting names switched off) only the built-in patterns
// and your own words mask: the folded line says so as it says that the local model left something unread.
test('summary: names not checked, also when no local model looks for names', async () => {
  const { summary } = await load();
  const mask = (label, reason) => ({ t: 'route', label, reason, done: true });
  const OFF = 'no local model looks for names, so only the built-in patterns and your own words were used';
  assert.strictEqual(summary([mask('Names not checked', OFF)]), 'Names not checked (no local model looks for names)');
  assert.strictEqual(summary([mask('Masked 7 private values', '7 new, ' + OFF)]), 'Masked 7 private values (no local model looks for names)');
  assert.strictEqual(summary([mask('Names not checked', 'what your connectors return is not masked, ' + OFF)]), 'Names not checked (no local model looks for names)',
    'the reason stands after another one');
  assert.strictEqual(summary([mask('Names not checked', 'your local model gave an error, so only the built-in patterns were used')]), 'Names not checked (your local model gave an error)');
  assert.strictEqual(summary([route('Sent to Claude Sonnet 5'), mask('Names not checked', OFF), think()]),
    'Sent to Claude Sonnet 5, names not checked (no local model looks for names), thought it through');
  assert.strictEqual(summary([mask('Masked 1 private value', 'no local model was asked to look')]), 'Masked 1 private value', 'only the reason of the mask step counts');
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

test('liveLabel: the agents answering in a round are named, then the final answer', async () => {
  const { liveLabel } = await load();
  const busy = { done: false, text: '' };
  assert.strictEqual(liveLabel(PANEL.map(who => seat(who, 1, 2, busy))), 'Round 1 of 2 · Analyst, Critic and Pragmatist are answering…');
  assert.strictEqual(liveLabel([seat('Analyst', 1, 2), seat('Critic', 1, 2, busy), seat('Pragmatist', 1, 2)]), 'Round 1 of 2 · Critic is still answering…', 'the order the answers come in does not matter');
  assert.strictEqual(liveLabel([seat('Analyst', 1, 2, busy), seat('Critic', 1, 2), seat('Pragmatist', 1, 2, busy)]), 'Round 1 of 2 · Analyst and Pragmatist are still answering…');
  assert.strictEqual(liveLabel([...PANEL.map(who => seat(who, 1, 2)), ...PANEL.map(who => seat(who, 2, 2, busy))]), 'Round 2 of 2 · Analyst, Critic and Pragmatist are answering…');
  assert.strictEqual(liveLabel([seat('Analyst', 1, 1, busy), seat('Critic', 1, 1, busy)]), 'Analyst and Critic are answering…', 'one round needs no number');
  assert.strictEqual(liveLabel([seat('Analyst', 1, 1, busy), seat('Critic', 1, 1, { failed: 'No.', text: '' })]), 'Analyst is still answering…', 'an agent that failed is not at work');
  // names that do not fit in the line are counted
  const five = ['Analyst', 'Critic', 'Pragmatist', 'Lawyer', 'Poet'].map((who, i) => ({ ...seat(who, 1, 2, busy), idx: i + 1 }));
  assert.strictEqual(liveLabel(five), 'Round 1 of 2 · 5 agents are answering…');
  assert.strictEqual(liveLabel([{ ...five[0], done: true, text: 'Yes.' }, ...five.slice(1)]), 'Round 1 of 2 · 4 agents are still answering…');
  assert.strictEqual(liveLabel([seat('Analyst', 1, 1, { ...busy, who: 'A security expert with a long name' }), seat('Critic', 1, 1, { ...busy, who: 'A lawyer who reads the small print' })]), '2 agents are answering…');
  // then the model that writes the final answer, also while that answer searches the web
  const talked = PANEL.map(who => seat(who, 1, 1));
  assert.strictEqual(liveLabel([...talked, final()]), 'Writing the final answer with Claude Sonnet 5…');
  assert.strictEqual(liveLabel([...talked, final(), search(false)]), 'Searching the web…');
  assert.strictEqual(liveLabel([...talked, final(), search()]), 'Writing the final answer with Claude Sonnet 5…', 'a step that is done hands the line back to the final answer');
  assert.strictEqual(liveLabel([...talked, final(), think(false)]), 'Thinking…');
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

test('holding: a command that waits for an OK or for its environment holds the whole reply up, the final answer of a discussion too', async () => {
  const { holding, rowWords } = await load();
  const talked = PANEL.map(who => seat(who, 1, 1));
  assert.strictEqual(holding([...talked, final(), cmd({ ask: true, done: false })]), true);
  assert.strictEqual(holding([...talked, final(), cmd({ wait: 'Getting the image…', done: false })]), true);
  assert.strictEqual(holding([cmd({ ask: true, done: false })]), true);
  assert.strictEqual(holding([...talked, final()]), false, 'the final answer is being written');
  assert.strictEqual(holding([...talked, final(), cmd({ ask: true }), think(false)]), false, 'a command that is done holds nothing up');
  assert.strictEqual(holding([{ t: 'tool', ask: true, wait: 'x', done: false }]), false, 'only commands ask and wait');
  assert.strictEqual(holding([]), false);
  // what the row of the final answer says meanwhile
  assert.deepEqual(rowWords('agent-final'), { label: 'Final answer', writing: 'Writing…', waiting: 'Waiting…', stopped: 'Stopped' });
});

/* ---- several computers in one reply (sandbox/tool.js names the computer of a step when more than one is in play) ---- */
const NAMES = { '': 'Default', q: 'Quiet room', f: 'Front desk' };
const on = (computer, more = {}) => cmd({ computer, computerName: NAMES[computer], ...more });
const masking = () => ({ t: 'route', label: 'Masking private values', reason: '' });       // the mask's step, at work
// A command that waits for an earlier one of its computer in the same round: it has not started (no done yet).
const QUEUED = { queued: true, done: undefined, exit: undefined };

test('commands on two computers: Ran 3 commands on 2 computers', async () => {
  const { summary } = await load();
  assert.strictEqual(summary([on(''), on('q'), on('q')]), 'Ran 3 commands on 2 computers');
  assert.strictEqual(summary([on(''), on('q'), on('f')]), 'Ran 3 commands on 3 computers');
  assert.strictEqual(summary([on(''), on('q'), on('q', { skipped: true })]), 'Ran 2 commands on 2 computers, skipped 1', 'the rest of the line as before');
  assert.strictEqual(summary([on(''), on(''), on('q', { skipped: true })]), 'Ran 2 commands, skipped 1', 'the commands that ran, ran on one computer');
  assert.strictEqual(summary([on(''), on('')]), 'Ran 2 commands', 'the steps name one computer');
  assert.strictEqual(summary([on('', { exit: undefined, stopped: true }), on('q', { exit: undefined, stopped: true })]), 'Stopped 2 commands on 2 computers');
  assert.strictEqual(summary([search(), on(''), on('q'), think()]), 'Searched the web, ran 2 commands on 2 computers, thought it through');
  assert.strictEqual(summary([on('', { error: 'Command failed' }), on('q')]), 'Ran 2 commands on 2 computers', 'a command that failed was still run');
});

test('two commands running at once: Running 2 commands…', async () => {
  const { liveLabel } = await load();
  assert.strictEqual(liveLabel([on('', { done: false }), on('q', { done: false })]), 'Running 2 commands…');
  assert.strictEqual(liveLabel([on('', { done: false }), on('q', { done: false }), on('f', { done: false })]), 'Running 3 commands…');
  assert.strictEqual(liveLabel([on(''), on('q', { done: false })]), 'Running a command…', 'one of them is done');
  // A call the model is still writing has not started (no done yet): it runs nothing yet.
  assert.strictEqual(liveLabel([on('', { done: false }), { t: 'cmd', command: '' }]), 'Running a command…');
});

test('a queued command is not counted as running', async () => {
  const { liveLabel } = await load();
  assert.strictEqual(liveLabel([on('q', { done: false }), on('q', QUEUED)]), 'Running a command…');
  assert.strictEqual(liveLabel([on('', { done: false }), on('q', { done: false }), on('q', QUEUED)]), 'Running 2 commands…');
});

test('a command running under a later step still speaks (lasting)', async () => {
  const { liveLabel } = await load();
  assert.strictEqual(liveLabel([on('', { done: false }), masking()]), 'Running a command…');
  assert.strictEqual(liveLabel([on('', { done: false }), on('q', { done: false }), masking()]), 'Running 2 commands…');
  assert.strictEqual(liveLabel([cmd({ done: false }), masking()]), 'Running a command…', 'with one computer too');
  assert.strictEqual(liveLabel([on('', { done: false }), on('q')]), 'Running a command…', 'the command of the other computer ended first');
  assert.strictEqual(liveLabel([cmd(), masking()]), 'Working…', 'nothing runs any more');
  // Of two steps that go on under later ones, the later one speaks.
  const talked = PANEL.map(who => seat(who, 1, 1));
  assert.strictEqual(liveLabel([...talked, final(), cmd({ done: false }), masking()]), 'Running a command…');
  assert.strictEqual(liveLabel([...talked, final(), cmd(), masking()]), 'Writing the final answer with Claude Sonnet 5…');
});

test('setting up names the computer', async () => {
  const { liveLabel, holding } = await load();
  const wait = 'The setup of “Quiet room” is running.';
  assert.strictEqual(liveLabel([on('q', { wait, done: false })]), 'Setting up “Quiet room”…');
  assert.strictEqual(liveLabel([on('', { done: false }), on('q', { wait, done: false })]), 'Setting up “Quiet room”…', 'while another one runs');
  assert.strictEqual(liveLabel([on('q', { wait, done: false }), on('q', { wait, done: false })]), 'Setting up “Quiet room”…');
  assert.strictEqual(liveLabel([on('', { wait, done: false }), on('q', { wait, done: false })]), 'Setting up 2 computers…');
  assert.strictEqual(liveLabel([on('q', { wait, done: false }), on('', { ask: true, done: false })]), 'Waiting for your OK…', 'a question comes first');
  assert.strictEqual(holding([on('q', { wait, done: false })]), true);
});

test('one computer: today\'s words', async () => {
  const { liveLabel, summary } = await load();
  assert.strictEqual(summary([cmd(), cmd()]), 'Ran 2 commands');
  assert.strictEqual(summary([cmd(), cmd({ skipped: true }), cmd({ exit: undefined, stopped: true })]), 'Ran 1 command, stopped 1, skipped 1');
  assert.strictEqual(liveLabel([cmd({ done: false })]), 'Running a command…');
  assert.strictEqual(liveLabel([cmd({ done: false }), cmd(QUEUED)]), 'Running a command…');
  assert.strictEqual(liveLabel([cmd({ wait: 'Getting the image…', done: false })]), 'Setting up the environment…');
  assert.strictEqual(liveLabel([cmd({ ask: true, done: false })]), 'Waiting for your OK…');
  assert.strictEqual(liveLabel([cmd()]), 'Working…');
});

// A command on a paired device whose question is open on the device (sandbox/tool.js sets deviceAsks while it asks
// there; design device-control 1.5): the line names the device, as the page's own question names nothing.
test('while a paired device asks, the line says Asking on it; a question of the page comes first', async () => {
  const { liveLabel, holding, summary } = await load();
  const laptop = (more = {}) => cmd({ done: false, exit: undefined, computer: 'pd-k3m9q2x7v1c8a4tz', computerName: 'Laptop', deviceAsks: true, ...more });
  assert.strictEqual(liveLabel([laptop()]), 'Asking on “Laptop”…');
  assert.strictEqual(liveLabel([laptop(), think(false)]), 'Asking on “Laptop”…', 'it holds the reply up');
  assert.strictEqual(holding([laptop()]), true);
  assert.strictEqual(liveLabel([laptop(), laptop({ computer: 'pd-2222222222222222', computerName: 'Phone' })]), 'Asking on 2 devices…');
  assert.strictEqual(liveLabel([laptop(), cmd({ ask: true, done: false })]), 'Waiting for your OK…', 'the page asks here, so that comes first');
  // Once it runs, or is done, the line is the one of any command.
  assert.strictEqual(liveLabel([laptop({ deviceAsks: undefined })]), 'Running a command…');
  assert.strictEqual(summary([cmd({ computer: 'pd-k3m9q2x7v1c8a4tz', computerName: 'Laptop', deviceAsks: true })]), 'Ran 1 command');
});

// A command with an error and no exit code never started (an unknown tool, an empty command, an environment that is
// gone, a setup that failed, a sandbox that could not run it, a device that refused): the line says it could not run,
// never that it ran. One with an exit code and an error still ran.
test('a command that could not start is counted apart from the ones that ran', async () => {
  const { summary } = await load();
  assert.strictEqual(summary([cmd({ exit: undefined, error: 'Unknown tool' })]), 'Could not run 1 command');
  assert.strictEqual(summary([cmd(), cmd({ exit: undefined, error: 'The sandbox could not run it: x' })]), 'Ran 1 command, could not run 1');
  assert.strictEqual(summary([cmd({ exit: undefined, error: 'x' }), cmd({ exit: undefined, stopped: true }), cmd({ exit: undefined }), cmd({ skipped: true })]),
    'Could not run 1 command, stopped 1, did not run 1, skipped 1');
  assert.strictEqual(summary([search(), cmd({ exit: undefined, error: 'x' }), cmd({ exit: undefined, error: 'y' })]), 'Searched the web, could not run 2 commands', 'not the first part: no capital');
  assert.strictEqual(summary([cmd({ error: 'Command failed' })]), 'Ran 1 command', 'a command with an exit code and an error was still run');
});

test('commands that could not start on two computers: Could not run 2 commands on 2 computers', async () => {
  const { summary } = await load();
  assert.strictEqual(summary([on('', { exit: undefined, error: 'x' }), on('q', { exit: undefined, error: 'y' })]), 'Could not run 2 commands on 2 computers');
  assert.strictEqual(summary([on(''), on('q', { exit: undefined, error: 'y' })]), 'Ran 1 command, could not run 1', 'the commands that ran, ran on one computer');
});

// A command stopped where it ran (a paired device stopped it, or its client ended while it ran; a sandbox the server
// stopped for its disk limit) has an error and no exit code, but it did start: the step is marked stopped
// (sandbox/tool.js), and the line counts it as stopped, never as one that could not run.
test('a command stopped where it ran counts as stopped, not as one that could not run', async () => {
  const { summary } = await load();
  assert.strictEqual(summary([cmd({ exit: undefined, label: 'Stopped on “Desk”', error: 'Stopped on the device', stopped: true, computer: 'pd-k3m9q2x7v1c8a4tz', computerName: 'Desk' })]), 'Stopped 1 command');
  assert.strictEqual(summary([cmd(), cmd({ exit: undefined, error: 'x', stopped: true }), cmd({ exit: undefined, error: 'y' })]), 'Ran 1 command, could not run 1, stopped 1');
  assert.strictEqual(summary([cmd({ exit: undefined, error: 'x', stopped: true }), cmd({ exit: undefined, stopped: true })]), 'Stopped 2 commands');
});

// A command whose answer was lost on its way back (the connection dropped after the request went out: sandbox/tool.js
// marks it lost, and stopped, as it may have run) is counted as one that may have run: never as one that ran, nor as one
// that could not run, nor as one that was stopped.
test('a command whose answer was lost counts as one that may have run', async () => {
  const { summary } = await load();
  const lost = (more = {}) => cmd({ exit: undefined, error: 'Sleutel lost the answer of the sandbox (Failed to fetch), so this command may have run', stopped: true, lost: true, ...more });
  assert.strictEqual(summary([lost()]), 'May have run 1 command');
  assert.strictEqual(summary([cmd(), lost(), lost()]), 'Ran 1 command, may have run 2');
  assert.strictEqual(summary([lost(), cmd({ exit: undefined, error: 'x' }), cmd({ exit: undefined, error: 'y', stopped: true })]), 'May have run 1 command, could not run 1, stopped 1');
  assert.strictEqual(summary([on('', { exit: undefined, error: 'x', stopped: true, lost: true }), on('q', { exit: undefined, error: 'y', stopped: true, lost: true })]), 'May have run 2 commands on 2 computers');
});

// The screen of a paired device (design device-control 1.7; build step P5): its steps (t: 'screen', sandbox/tool.js) are
// counted as uses of the screen, after the commands of the reply; while one runs, while the device asks, and while the
// page holds a screenshot for Send, the line says so.
test('the screen of a device: Ran 1 command and used the screen of “Laptop” 7 times; live, asking and held', async () => {
  const { summary, liveLabel, holding } = await load();
  const screen = (more = {}) => ({ t: 'screen', act: 'left_click', computer: 'pd-1', computerName: 'Laptop', label: 'Clicked on “Laptop”', done: true, ...more });
  const seven = Array.from({ length: 7 }, () => screen());
  assert.strictEqual(summary([cmd({ computer: 'pd-1', computerName: 'Laptop' }), ...seven]), 'Ran 1 command and used the screen of “Laptop” 7 times');
  assert.strictEqual(summary([think(), screen()]), 'Used the screen of “Laptop” once, thought it through');
  assert.strictEqual(summary([screen(), screen({ error: 'You did not allow it on the device' }), screen({ error: 'Not done' })]), 'Used the screen of “Laptop” once, 2 actions not done');
  assert.strictEqual(summary([screen({ error: 'Not done' })]), 'Could not use the screen of “Laptop”');
  // While the reply is written.
  assert.strictEqual(liveLabel([screen({ done: false })]), 'Using the screen of “Laptop”…');
  assert.strictEqual(liveLabel([screen({ done: false, deviceAsks: true })]), 'Asking on “Laptop”…');
  assert.strictEqual(liveLabel([screen({ done: false, ask: 'hold' })]), 'Waiting for your OK…');
  assert.strictEqual(holding([screen({ done: false, ask: 'hold' })]), true);
  assert.strictEqual(holding([screen({ done: false })]), false);
});

// Stopped by the person once the device had the actions (sandbox/tool.js marks them stopped: they may have clicked or
// typed in part): the line above the steps says so, as their rows do (ui/steps.js 'Stopped on “Laptop”'), never that
// the screen could not be used. Device-control fix round 3a, round 2.
test('steps stopped on the screen of a device say so in the line above them, as their rows do', async () => {
  const { summary } = await load();
  const screen = (more = {}) => ({ t: 'screen', act: 'left_click', computer: 'pd-1', computerName: 'Laptop', label: 'Clicked on “Laptop”', done: true, ...more });
  assert.strictEqual(summary([screen({ stopped: true }), screen({ stopped: true })]), 'Stopped on the screen of “Laptop”');
  assert.strictEqual(summary([screen(), screen({ stopped: true })]), 'Used the screen of “Laptop” once, 1 action stopped');
  assert.strictEqual(summary([screen({ stopped: true }), screen({ error: 'Not done' })]), 'Stopped on the screen of “Laptop”, 1 action not done');
  assert.strictEqual(summary([screen(), screen({ stopped: true }), screen({ stopped: true }), screen({ error: 'Not done' })]), 'Used the screen of “Laptop” once, 2 actions stopped, 1 action not done');
  assert.strictEqual(summary([think(), screen({ stopped: true })]), 'Stopped on the screen of “Laptop”, thought it through');
  // With commands the line says both at once, the screen part after the commands.
  const laptopCmd = cmd({ computer: 'pd-1', computerName: 'Laptop' });
  assert.strictEqual(summary([laptopCmd, screen({ stopped: true })]), 'Ran 1 command and stopped on the screen of “Laptop”');
  assert.strictEqual(summary([laptopCmd, screen({ error: 'Not done' })]), 'Ran 1 command and could not use the screen of “Laptop”');
  assert.strictEqual(summary([laptopCmd, screen(), screen({ stopped: true })]), 'Ran 1 command and used the screen of “Laptop” once, 1 action stopped');
});

// A step the reply ended while it still worked or waited (the page's question, the device's question before it had the
// job: its label is still Using, Wants to use or Waiting for your OK on) did nothing on the device, and its row says Not
// done on “Laptop” (ui/steps.js): the line above the steps never says the screen was used, and Retry warns of nothing.
test('steps the reply ended while they waited say in the line above them that the screen could not be used, as their rows do', async () => {
  const { summary, screenWorking } = await load();
  const screen = (more = {}) => ({ t: 'screen', act: 'left_click', computer: 'pd-1', computerName: 'Laptop', done: true, ...more });
  const wants = screen({ label: 'Wants to use the screen of “Laptop”' }), using = screen({ label: 'Using the screen of “Laptop”' }), waiting = screen({ label: 'Waiting for your OK on “Laptop”' });
  assert.strictEqual(summary([wants, wants]), 'Could not use the screen of “Laptop”');
  assert.strictEqual(summary([using]), 'Could not use the screen of “Laptop”');
  assert.strictEqual(summary([waiting]), 'Could not use the screen of “Laptop”');
  assert.strictEqual(summary([screen({ label: 'Clicked on “Laptop”' }), wants]), 'Used the screen of “Laptop” once, 1 action not done');
  assert.strictEqual(summary([cmd({ computer: 'pd-1', computerName: 'Laptop' }), wants]), 'Ran 1 command and could not use the screen of “Laptop”');
  // One stopped once the device had it keeps saying so, whatever its label still says.
  assert.strictEqual(summary([screen({ label: 'Using the screen of “Laptop”', stopped: true })]), 'Stopped on the screen of “Laptop”');
  // The rule itself, which ui/steps.js and ui/message-parts.js read too.
  assert.deepStrictEqual([wants, using, waiting, screen({ label: 'Clicked on “Laptop”' }), screen({})].map(screenWorking), [true, true, true, false, false]);
});

// The line above a batch the person skipped at the page's question, or one whose answer from the device was lost on its
// way back (IMPROVE1 note 5): it says what the rows say, never that the screen could not be used.
test('a skipped batch says Skipped, a lost one says it may have used the screen', async () => {
  const { summary } = await load();
  const screen = (more = {}) => ({ t: 'screen', act: 'left_click', computer: 'pd-1', computerName: 'Laptop', label: 'Clicked on “Laptop”', done: true, ...more });
  // Every step of a skipped batch is marked skipped (sandbox/tool.js), and the line counts those.
  const skip = () => screen({ skipped: true, label: 'Skipped on “Laptop”', error: 'You chose not to do these actions' });
  const skipped = [skip(), skip()];
  assert.strictEqual(summary(skipped), 'Skipped 2 actions on the screen of “Laptop”');
  assert.strictEqual(summary([skip()]), 'Skipped 1 action on the screen of “Laptop”');
  assert.strictEqual(summary([cmd({ computer: 'pd-1', computerName: 'Laptop' }), ...skipped]), 'Ran 1 command and skipped 2 actions on the screen of “Laptop”');
  assert.strictEqual(summary([think(), ...skipped]), 'Skipped 2 actions on the screen of “Laptop”, thought it through');
  // What the device or the network did is no skip of the person's: a batch that failed (the device was offline) or that
  // the device refused before the skipped one counts as not done, and so does the rest of a batch an older page marked
  // skipped only at its first step.
  const notDone = more => screen({ label: 'Not done on “Laptop”', error: 'Not done', ...more });
  assert.strictEqual(summary([notDone(), notDone(), ...skipped]), 'Skipped 2 actions on the screen of “Laptop”, 2 actions not done');
  assert.strictEqual(summary([notDone({ label: 'Not allowed on “Laptop”', error: 'You did not allow it on the device' }), ...skipped]), 'Skipped 2 actions on the screen of “Laptop”, 1 action not done');
  assert.strictEqual(summary([skip(), notDone({ error: 'An earlier action of this turn did not go through' })]), 'Skipped 1 action on the screen of “Laptop”, 1 action not done');
  // A batch whose answer was lost on its way back: every step is stopped and lost.
  const lost = more => screen({ label: 'Answer lost from “Laptop”', error: 'Sleutel lost the answer of the device, so these actions may have been done', stopped: true, lost: true, ...more });
  assert.strictEqual(summary([lost(), lost()]), 'May have used the screen of “Laptop”');
  assert.strictEqual(summary([cmd({ computer: 'pd-1', computerName: 'Laptop' }), lost()]), 'Ran 1 command and may have used the screen of “Laptop”');
  // Otherwise as before: a step used, or one stopped that is not lost, keeps the words of today.
  assert.strictEqual(summary([screen(), lost()]), 'Used the screen of “Laptop” once, 1 action stopped');
  assert.strictEqual(summary([screen({ stopped: true }), lost()]), 'Stopped on the screen of “Laptop”');
  assert.strictEqual(summary([screen({ error: 'Not done' })]), 'Could not use the screen of “Laptop”');
  assert.strictEqual(summary([screen({ error: 'You did not allow it on the device' }), screen({ error: 'Not done' })]), 'Could not use the screen of “Laptop”', 'a No on the device is no Skip');
});
