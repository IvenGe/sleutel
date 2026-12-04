'use strict';
// One reply as a run of steps (web/app/chat/turn.js), checked without a browser with steps of the test's own making:
// the order of the steps, a step that fails, a reply that is stopped half-way, and what always runs at the end.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');

const APP = path.join(__dirname, '..', '..', 'web', 'app');
const load = () => import(pathToFileURL(path.join(APP, 'chat/turn.js')));

// Steps that write down what they do, and a turn with a stop button of its own.
function scene() {
  const log = [], controller = new AbortController();
  const turn = { signal: controller.signal };
  const step = name => () => { log.push(name); };
  const later = name => async () => { await new Promise(r => setTimeout(r, 5)); log.push(name); };
  const adds = word => (t, text) => { log.push(`system ${word}`); return [text, word].filter(Boolean).join('\n\n'); };
  const addsLater = word => async (t, text) => { await new Promise(r => setTimeout(r, 5)); log.push(`system ${word}`); return [text, word].filter(Boolean).join('\n\n'); };
  const failed = (t, e) => { log.push(`failed: ${e.name}: ${e.message}`); };
  const sent = async t => { log.push(`send with "${t.system.replace(/\n\n/g, ' | ')}"`); };
  const aborted = () => Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });
  return { log, controller, turn, step, later, adds, addsLater, failed, sent, aborted };
}

test('the steps run in their order, and the system text goes from one step to the next', async () => {
  const { runTurn } = await load(), s = scene();
  await runTurn(s.turn, { prepare: [s.step('links'), s.later('router'), s.step('mask')], system: [s.adds('base'), s.addsLater('project files'), s.adds('tools')],
    send: s.sent, failed: s.failed, finish: [s.step('unmask'), s.step('keep')], after: [s.step('read aloud'), s.step('name')] });
  assert.deepEqual(s.log, ['links', 'router', 'mask', 'system base', 'system project files', 'system tools', 'send with "base | project files | tools"',
    'unmask', 'keep', 'read aloud', 'name']);
  assert.equal(s.turn.system, 'base\n\nproject files\n\ntools');
});

test('a step with nothing to wait for is not waited for: what an earlier step started comes after the start of the request', async () => {
  const { runTurn } = await load(), s = scene();
  // Like the models that compare: started by one step, they go on by themselves while the next steps mask the system text.
  const starts = (t, text) => { Promise.resolve().then(() => s.log.push('the comparing model goes on')); return text; };
  const send = t => { s.log.push('the request starts'); return new Promise(r => setTimeout(r, 5)); };
  await runTurn(s.turn, { prepare: [], system: [s.adds('base'), starts, s.adds('mask'), s.adds('tools')], send, failed: s.failed, finish: [], after: [] });
  assert.deepEqual(s.log, ['system base', 'system mask', 'system tools', 'the request starts', 'the comparing model goes on']);
});

test('a step that fails: the steps after it do not run, the reply says why, and the finishing steps still run', async () => {
  const { runTurn } = await load(), s = scene();
  const breaks = () => { s.log.push('router'); throw new Error('no answer'); };
  await runTurn(s.turn, { prepare: [s.step('links'), breaks, s.step('mask')], system: [s.adds('base')], send: s.sent, failed: s.failed,
    finish: [s.step('unmask'), s.step('keep')], after: [s.step('name')] });
  assert.deepEqual(s.log, ['links', 'router', 'failed: Error: no answer', 'unmask', 'keep', 'name']);
});

test('a step whose promise fails counts as a failed step too, also among the steps of the system text', async () => {
  const { runTurn } = await load(), s = scene();
  const breaksLater = async () => { await null; throw new Error('the project files could not be read'); };
  await runTurn(s.turn, { prepare: [s.step('links')], system: [s.adds('base'), breaksLater, s.adds('tools')], send: s.sent, failed: s.failed,
    finish: [s.step('keep')], after: [] });
  assert.deepEqual(s.log, ['links', 'system base', 'failed: Error: the project files could not be read', 'keep']);
});

test('stopped half-way: the steps that do not look at the stop run on, the first one that does ends the reply', async () => {
  const { runTurn } = await load(), s = scene();
  const stop = () => { s.log.push('the person stops'); s.controller.abort(); };
  const asks = t => { s.log.push('router'); if (t.signal.aborted) throw s.aborted(); };   // like fetch() with the signal of the turn
  await runTurn(s.turn, { prepare: [s.step('links'), stop, s.step('plan note'), asks, s.step('mask')], system: [s.adds('base')], send: s.sent, failed: s.failed,
    finish: [s.step('keep')], after: [s.step('name')] });
  assert.deepEqual(s.log, ['links', 'the person stops', 'plan note', 'router', 'failed: AbortError: The user aborted a request.', 'keep', 'name']);
});

test('stopped while the reply is written: the reply is stopped, then finished and kept as far as it got', async () => {
  const { runTurn } = await load(), s = scene();
  const send = t => new Promise((resolve, reject) => { s.log.push('writing'); t.signal.addEventListener('abort', () => reject(s.aborted())); });
  const running = runTurn(s.turn, { prepare: [], system: [s.adds('base')], send, failed: s.failed, finish: [s.step('unmask'), s.step('keep')], after: [s.step('read aloud')] });
  await new Promise(r => setTimeout(r, 5));
  s.controller.abort();
  await running;
  assert.deepEqual(s.log, ['system base', 'writing', 'failed: AbortError: The user aborted a request.', 'unmask', 'keep', 'read aloud']);
});

test('after the finishing steps come the steps after the reply, and nobody waits for what they start', async () => {
  const { runTurn } = await load(), s = scene();
  const fails = async () => { throw Object.assign(new Error('Overloaded'), { status: 529 }); };
  const forever = () => { s.log.push('naming the chat'); return new Promise(() => {}); };
  const done = await Promise.race([
    runTurn(s.turn, { prepare: [s.step('links')], system: [s.adds('base')], send: fails, failed: s.failed, finish: [s.step('unmask'), s.step('keep')], after: [forever, s.step('more')] }).then(() => 'done'),
    new Promise(r => setTimeout(() => r('still waiting'), 200))]);
  assert.equal(done, 'done');
  assert.deepEqual(s.log, ['links', 'system base', 'failed: Error: Overloaded', 'unmask', 'keep', 'naming the chat', 'more']);
});

test('with no steps at all, a reply is still sent with an empty system text', async () => {
  const { runTurn } = await load(), s = scene();
  await runTurn(s.turn, { prepare: [], system: [], send: s.sent, failed: s.failed, finish: [], after: [] });
  assert.deepEqual(s.log, ['send with ""']);
  assert.equal(s.turn.system, '');
});
