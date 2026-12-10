'use strict';
// What can be asked of the runner (lib/routes.js): what each route checks itself, what it hands on, and that
// commands for one sandbox wait for each other. The parts behind the routes only write down what they were asked.
const test = require('node:test');
const assert = require('node:assert/strict');
const createRoutes = require('../../lib/routes');
const createQueue = require('../../lib/queue');
const { boxName } = require('../../lib/sandbox');
const { fail } = require('../../lib/util');
const { settle, aSpec, fakeClock } = require('./fakes');

const ANN = 'aaaaaaaa1111', BOB = 'bbbbbbbb2222', BOX = 'sbx-0123456789abcdef0123';
// asked: what the parts behind the routes were asked, in order. runs: the commands that are running; each one
// ends when the test calls its end(answer). waits: [ms, end] of each wait for a turn; end() says the time is up.
function setup() {
  const asked = [], runs = [], waits = [], clock = fakeClock(), queue = createQueue({ sleep: ms => new Promise(end => waits.push([ms, end])) });
  const part = name => async b => { asked.push([name, b]); return { from: name }; };
  const routes = createRoutes({
    status: part('status'), stop: part('stop'), bootLog: part('bootLog'), queued: queue.queued,
    readFile: async (b, download) => { asked.push(['readFile', b]); download(21).end('the bytes of the file'); },
    normSpec: async (env, legacyInternet) => {
      asked.push(['normSpec', env, legacyInternet]);
      if (env && env.id === 'broken') throw fail(400, 'The environment has no valid id.');
      return aSpec(env || {});
    },
    run: (b, spec, ctl) => new Promise(end => { asked.push(['run', b.command]); runs.push({ b, spec, ctl, end }); }), clock,
  });
  // Asks one route and gives what it answered: ['json', code, object] or ['download', size, what was written].
  // leave(): the one who asked goes away. bodyDone: how often the route said that it is done with the files.
  const ask = async (path, b) => { const out = { answer: null, leave: null, bodyDone: 0 }; out.done = routes.get(path)(b, answerTo(out)); return out; };
  const answerTo = out => ({ json: (code, obj) => { out.answer = ['json', code, obj]; },
    download: size => { out.answer = ['download', size, '']; return { end: text => { out.answer[2] += text; } }; }, onLeave: fn => { out.leave = fn; }, bodyDone: () => { out.bodyDone++; } });
  const answer = async (path, b) => { const out = await ask(path, b); await out.done; return out.answer; };
  return { asked, runs, waits, clock, busy: queue.busy, routes, ask, answer };
}

test('the routes of the runner', () => {
  assert.deepEqual([...setup().routes.keys()], ['/status', '/stop', '/file', '/log', '/run']);
});

test('/status and /log hand the request to the part behind them and send what it says', async () => {
  const r = setup(), b = { owner: ANN, detail: true };
  assert.deepEqual(await r.answer('/status', b), ['json', 200, { from: 'status' }]);
  assert.deepEqual(await r.answer('/log', { owner: ANN, box: BOX }), ['json', 200, { from: 'bootLog' }]);
  assert.deepEqual(r.asked, [['status', b], ['bootLog', { owner: ANN, box: BOX }]]);
});

test('/stop only takes the name of a sandbox and the id of an environment', async () => {
  const r = setup();
  for (const box of ['sbx-123', 'sbx-0123456789ABCDEF0123', BOX + '0', '../etc', 42, '']) assert.deepEqual(await r.answer('/stop', { owner: ANN, box }), ['json', 400, { error: 'box' }], String(box));
  for (const env of ['has space', '../x', 'x'.repeat(41), '', {}]) assert.deepEqual(await r.answer('/stop', { owner: ANN, env }), ['json', 400, { error: 'env' }], String(env));
  assert.deepEqual(await r.answer('/stop', { owner: ANN, box: 'nonsense', env: 'has space' }), ['json', 400, { error: 'box' }], 'the sandbox is looked at first');
  assert.deepEqual(r.asked, [], 'nothing was stopped');
});

test('/stop for one sandbox, one environment or everything goes to the part that removes sandboxes', async () => {
  const r = setup(), all = { owner: ANN }, one = { owner: ANN, box: BOX }, env = { owner: ANN, env: 'my_env-1', wipe: true }, nothing = { owner: ANN, box: null, env: null };
  for (const b of [all, one, env, nothing]) assert.deepEqual(await r.answer('/stop', b), ['json', 200, { from: 'stop' }]);
  assert.deepEqual(r.asked, [['stop', all], ['stop', one], ['stop', env], ['stop', nothing]]);
});

test('a stop with a session that is not one is refused and removes nothing', async () => {
  const r = setup();
  for (const session of ['x', '../etc', 5, '', 12345, ['chat-1'], { id: 'chat-1' }, 'chat 1', 'chat-1:alpha', 'x'.repeat(65)]) {
    assert.deepEqual(await r.answer('/stop', { owner: ANN, session }), ['json', 400, { error: 'session' }], JSON.stringify(session));
    assert.deepEqual(await r.answer('/stop', { owner: ANN, session, env: 'alpha', wipe: true }), ['json', 400, { error: 'session' }], 'also with an environment: ' + JSON.stringify(session));
  }
  assert.deepEqual(await r.answer('/stop', { owner: ANN, box: BOX, session: '../etc' }), ['json', 400, { error: 'session' }], 'also next to the name of a sandbox');
  assert.deepEqual(await r.answer('/stop', { owner: ANN, box: 'nonsense', session: '../etc' }), ['json', 400, { error: 'box' }], 'the sandbox is still looked at first');
  assert.deepEqual(r.asked, [], 'nothing was stopped');
});

test('a stop for a chat goes to the part that removes sandboxes with the chat', async () => {
  const r = setup(), chat = { owner: ANN, session: 'chat-1' }, inEnv = { owner: ANN, session: 'chat_0001-x', env: 'alpha', wipe: true }, none = { owner: ANN, session: null, box: BOX };
  for (const b of [chat, inEnv, none]) assert.deepEqual(await r.answer('/stop', b), ['json', 200, { from: 'stop' }]);
  assert.deepEqual(r.asked, [['stop', chat], ['stop', inEnv], ['stop', none]]);
});

test('/file lets the part that reads the file send it', async () => {
  const r = setup(), b = { owner: ANN, box: BOX, path: 'plot.png' };
  assert.deepEqual(await r.answer('/file', b), ['download', 21, 'the bytes of the file']);
  assert.deepEqual(r.asked, [['readFile', { owner: ANN, box: BOX, path: 'plot.png' }]]);
});

test('/file from an older page, which names the chat: that is the sandbox of the chat in the default environment', async () => {
  const r = setup();
  await r.answer('/file', { owner: ANN, session: 'chat-1', path: 'a.txt' });
  await r.answer('/file', { owner: ANN, session: 'chat-1', box: BOX, path: 'a.txt' });
  await r.answer('/file', { owner: ANN, session: 'no', path: 'a.txt' });
  assert.deepEqual(r.asked.map(a => a[1].box), [boxName(ANN, { id: 'default', scope: 'chat' }, 'chat-1'), BOX, undefined], 'a sandbox that is named stays; a chat that cannot be one names nothing');
});

test('/run needs a chat and a command before anything else is looked at', async () => {
  const r = setup(), ok = { owner: ANN, session: 'chat-1', command: 'ls', env: { id: 'broken' } };
  for (const session of [undefined, '', 'abc', 'has space', 'x'.repeat(65), '../../x']) assert.deepEqual(await r.answer('/run', { ...ok, session }), ['json', 400, { error: 'session' }], String(session));
  for (const command of [undefined, '', '   \n', 42, ['ls'], 'x'.repeat(100001)]) assert.deepEqual(await r.answer('/run', { ...ok, command }), ['json', 400, { error: 'command' }], String(command).slice(0, 20));
  assert.deepEqual(await r.answer('/run', { ...ok, session: '', command: '' }), ['json', 400, { error: 'session' }], 'the chat is looked at first');
  assert.deepEqual(r.asked, [], 'the environment was not even checked');
});

test('/run checks the environment, runs the command in the sandbox of the chat and sends its answer', async () => {
  const r = setup(), b = { owner: ANN, session: 'chat-1', command: 'ls', env: { id: 'work', net: 'open' }, internet: 1 };
  const out = await r.ask('/run', b); await settle();
  assert.deepEqual(r.asked, [['normSpec', { id: 'work', net: 'open' }, true], ['run', 'ls']]);
  const [running] = r.runs;
  assert.equal(running.b, b);
  assert.deepEqual(running.spec, aSpec({ id: 'work', net: 'open' }));
  assert.deepEqual(Object.keys(running.ctl), ['gone', 'stop', 'filesIn', 'came']);
  assert.deepEqual([running.ctl.gone, running.ctl.stop, running.ctl.came], [false, null, r.clock()], 'came: what the time it may take counts from');
  running.ctl.filesIn();
  assert.equal(out.bodyDone, 1, 'the part that runs it can say when the files that came along are in the sandbox');
  assert.equal(r.busy.has(boxName(ANN, running.spec, 'chat-1')), true, 'the sandbox has work while the command runs');
  running.end({ exit: 0, stdout: 'a.txt\n' }); await out.done;
  assert.deepEqual(out.answer, ['json', 200, { exit: 0, stdout: 'a.txt\n' }]);
  assert.equal(r.busy.has(boxName(ANN, running.spec, 'chat-1')), false);
});

test('/run: the old switch for internet only counts as a yes or a no', async () => {
  const r = setup();
  for (const internet of [undefined, 0, '', 'yes', true]) { const out = await r.ask('/run', { owner: ANN, session: 'chat-1', command: 'ls', internet }); await settle(); r.runs.pop().end({}); await out.done; }
  assert.deepEqual(r.asked.filter(a => a[0] === 'normSpec').map(a => a[2]), [false, false, false, true, true]);
});

test('/run: an environment that is refused is not run; the refusal is for the one who asked', async () => {
  const r = setup(), out = await r.ask('/run', { owner: ANN, session: 'chat-1', command: 'ls', env: { id: 'broken' } });
  await assert.rejects(out.done, { code: 400, message: 'The environment has no valid id.' });
  assert.deepEqual([r.runs.length, out.answer, out.leave], [0, null, null]);
});

test('/run: two commands for one sandbox run one after the other', async () => {
  const r = setup(), b = { owner: ANN, session: 'chat-1' };
  const first = await r.ask('/run', { ...b, command: 'sleep 5' }), second = await r.ask('/run', { ...b, command: 'ls' });
  await settle();
  assert.deepEqual(r.asked.filter(a => a[0] === 'run'), [['run', 'sleep 5']], 'the second waits');
  assert.equal(second.answer, null);
  r.runs[0].end({ exit: 0 }); await first.done; await settle();
  assert.deepEqual(r.asked.filter(a => a[0] === 'run'), [['run', 'sleep 5'], ['run', 'ls']]);
  r.runs[1].end({ exit: 0 }); await second.done;
  assert.deepEqual([first.answer, second.answer], [['json', 200, { exit: 0 }], ['json', 200, { exit: 0 }]]);
});

// It would otherwise run on after the API gave up on it (after 110 seconds), unseen and not in the activity log.
test('/run: a command that does not get its turn in time is not run; the page hears that it can ask again', async () => {
  const r = setup(), b = { owner: ANN, session: 'chat-1' };
  const first = await r.ask('/run', { ...b, command: 'sleep 85' }), second = await r.ask('/run', { ...b, command: 'ls' });
  await settle();
  assert.deepEqual(r.waits.map(w => w[0]), [20000], 'the second waits twenty seconds at most');
  r.waits[0][1](); await second.done;
  assert.deepEqual(second.answer, ['json', 200, { env: 'default', setup: 'running', step: 'queue', gen: 'none', log: 'Another command is still running in this sandbox. This one runs when it is done.' }]);
  r.runs[0].end({ exit: 0 }); await first.done; await settle();
  assert.deepEqual(r.asked.filter(a => a[0] === 'run'), [['run', 'sleep 85']], 'and it does not run later either');
  assert.equal(r.busy.has(boxName(ANN, aSpec(), 'chat-1')), false);
});

test('/run: the longer a command may take, the shorter it waits for its turn, so that both fit in the time of a request', async () => {
  const r = setup(), b = { owner: ANN, session: 'chat-1', command: 'ls' };
  await r.ask('/run', { ...b, command: 'sleep 85' }); await settle();
  for (const timeout of [undefined, 1, 70, 75, 89, 90, 600]) { await r.ask('/run', { ...b, timeout }); await settle(); }
  assert.deepEqual(r.waits.map(w => w[0]), [20000, 20000, 20000, 15000, 1000, 0, 0]);
});

test('/run: other chats, other environments and other users do not wait', async () => {
  const r = setup(), b = { owner: ANN, session: 'chat-1', command: 'sleep 5' };
  for (const other of [b, { ...b, session: 'chat-2' }, { ...b, env: { id: 'work' } }, { ...b, owner: BOB }]) await r.ask('/run', other);
  await settle();
  assert.equal(r.runs.length, 4);
});

test('/run: all chats of a shared environment use one sandbox, so their commands wait for each other', async () => {
  const r = setup(), b = { owner: ANN, command: 'make', env: { id: 'proj', scope: 'shared' } };
  await r.ask('/run', { ...b, session: 'chat-1' }); await r.ask('/run', { ...b, session: 'chat-2' }); await r.ask('/run', { ...b, session: 'chat-3', owner: BOB });
  await settle();
  assert.deepEqual(r.runs.map(x => [x.b.owner, x.b.session]), [[ANN, 'chat-1'], [BOB, 'chat-3']]);
});

test('/run: when the one who asked goes away, a command that waits is told so, and one that runs is stopped', async () => {
  const r = setup(), b = { owner: ANN, session: 'chat-1' };
  const first = await r.ask('/run', { ...b, command: 'sleep 600' }); await settle();
  const { ctl } = r.runs[0]; let stopped = 0;
  ctl.stop = () => { stopped++; };                                   // what run.js sets while the command runs
  first.leave();
  assert.deepEqual([ctl.gone, stopped], [true, 1]);
  const second = await r.ask('/run', { ...b, command: 'ls' }); await settle();
  second.leave();                                                    // still waiting for its turn: nothing to stop yet
  r.runs[0].end({}); await settle();
  assert.deepEqual([r.runs[1].ctl.gone, r.runs[1].ctl.stop], [true, null], 'the part that runs it sees that nobody waits for the answer');
});
