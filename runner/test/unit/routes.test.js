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
// withBusy: the routes are told which sandboxes have work (queue.busy), as runner.js tells them. copyMost: the bytes of
// copies of files that may wait at once (the default of routes.js when not given).
function setup({ withBusy = false, copyMost } = {}) {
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
    ...(withBusy ? { busy: queue.busy } : {}), ...(copyMost ? { copyMost } : {}),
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

// IMPROVE4 (server-2): a command with files for a sandbox that has work, whose body came in the buffer that large bodies
// share (http.js: a body over 1 MB), gets copies of its files and gives the turn of large bodies back (bodyDone) before it
// waits in its sandbox's line. The copies that wait take at most copyMost bytes at once (40 MB); a command with files for
// which there is no room then lets its files go at once, gives the turn back, waits without them until its sandbox is
// free (or its time to wait is up), and is then told to ask again, so that the page sends its files again only once they
// can be taken. A command whose body was small never took the turn: it waits with its files as before, taking no room.
// Every other command is as before.
const fileOf = (n, size = 1e6) => ({ name: 'f' + n, b64: Buffer.alloc(size, n) });
const NOT_YET = { env: 'default', setup: 'running', step: 'queue', gen: 'none', log: 'Another command is still running in this sandbox. This one runs when it is done.' };
test('/run: a command with files for a busy sandbox waits with copies of its files, and the turn of large bodies is given back first', async () => {
  const r = setup({ withBusy: true }), b = { owner: ANN, session: 'chat-1' };
  await r.ask('/run', { ...b, command: 'sleep 85' }); await settle();
  const sent = fileOf(1), waiting = await r.ask('/run', { ...b, command: 'cat f1', files: [sent, { name: 'small', b64: 'aGk=' }] }); await settle();
  assert.equal(waiting.bodyDone, 1, 'the turn is given back before it waits');
  assert.equal(waiting.answer, null, 'it waits in its line');
  sent.b64.fill(9);                                                  // the shared buffer is used for the next body
  r.runs[0].end({ exit: 0 }); await settle();
  const got = r.runs[1].b.files;
  assert.deepEqual([got[0].name, got[0].b64.equals(Buffer.alloc(1e6, 1)), got[1]], ['f1', true, { name: 'small', b64: 'aGk=' }], 'its own copy, byte for byte as sent');
  r.runs[1].end({ exit: 0 }); await waiting.done;
  assert.deepEqual(waiting.answer, ['json', 200, { exit: 0 }]);
});

test('/run: the copies are counted in bytes, not in commands: three commands of 1 MB wait with copies at once', async () => {
  const r = setup({ withBusy: true });
  for (const session of ['chat-1', 'chat-2', 'chat-3']) await r.ask('/run', { owner: ANN, session, command: 'sleep 85' });
  await settle();
  const waiting = [];
  for (const [n, session] of [[1, 'chat-1'], [2, 'chat-2'], [3, 'chat-3']]) waiting.push(await r.ask('/run', { owner: ANN, session, command: 'cat f' + n, files: [fileOf(n)] }));
  await settle();
  assert.deepEqual(waiting.map(w => [w.answer, w.bodyDone]), [[null, 1], [null, 1], [null, 1]], 'all three wait in their lines with copies');
  r.runs.slice(0, 3).forEach(x => x.end({ exit: 0 })); await settle();
  assert.deepEqual(r.runs.slice(3).map(x => [x.b.command, x.b.files[0].b64.equals(Buffer.alloc(1e6, +x.b.command.slice(-1)))]), [['cat f1', true], ['cat f2', true], ['cat f3', true]]);
});

test('/run: with no room for a copy, a command lets its files go at once and waits without them until its sandbox is free, then is told to ask again', async () => {
  const r = setup({ withBusy: true, copyMost: 2.5e6 });
  for (const session of ['chat-1', 'chat-2', 'chat-3']) await r.ask('/run', { owner: ANN, session, command: 'sleep 85' });
  await settle();
  const one = await r.ask('/run', { owner: ANN, session: 'chat-1', command: 'a', files: [fileOf(1)] });
  const two = await r.ask('/run', { owner: BOB, session: 'chat-9', command: 'sleep 85' }); await settle();
  const three = await r.ask('/run', { owner: ANN, session: 'chat-2', command: 'b', files: [fileOf(2)] });
  const four = await r.ask('/run', { owner: ANN, session: 'chat-3', command: 'c', files: [fileOf(3)] }); await settle();
  assert.deepEqual([one.bodyDone, three.bodyDone], [1, 1], 'two copies of 1 MB fit in 2.5 MB');
  assert.deepEqual([four.answer, four.bodyDone], [null, 1], 'the third has no room: it gives the turn back at once and waits, not told at once to ask again');
  // A command without files for a busy sandbox waits as before, and takes no room.
  const plain = await r.ask('/run', { owner: ANN, session: 'chat-3', command: 'ls' }); await settle();
  assert.deepEqual([plain.answer, plain.bodyDone], [null, 0]);
  // A command with files for a sandbox that has no work goes on as before: run.js says when its files are in.
  const free = await r.ask('/run', { owner: BOB, session: 'chat-8', command: 'd', files: [fileOf(4)] }); await settle();
  assert.equal(free.bodyDone, 0);
  assert.ok(r.asked.some(a => a[0] === 'run' && a[1] === 'd'), 'it runs at once');
  // The first long command ends: the copy that waited for it runs and ends; its room is free for another.
  r.runs[0].end({ exit: 0 }); await settle();
  r.runs.find(x => x.b.command === 'a').end({ exit: 0 }); await one.done; await settle();
  const five = await r.ask('/run', { owner: ANN, session: 'chat-2', command: 'e', files: [fileOf(5)] }); await settle();
  assert.deepEqual([five.answer, five.bodyDone], [null, 1], 'it waits with its copy, as the room was given back');
  assert.equal(four.answer, null, 'the one without room still waits while its sandbox has work');
  // The long command of its sandbox ends: it is told to ask again (its files are gone), and never runs; the command
  // queued after it runs.
  r.runs.find(x => x.b.owner === ANN && x.b.session === 'chat-3' && x.b.command === 'sleep 85').end({ exit: 0 }); await four.done; await settle();
  assert.deepEqual(four.answer, ['json', 200, NOT_YET]);
  assert.equal(r.asked.some(a => a[0] === 'run' && a[1] === 'c'), false, 'the one told to ask again never runs');
  assert.ok(r.asked.some(a => a[0] === 'run' && a[1] === 'ls'), 'the command after it runs');
  assert.ok(two && three.answer === null);
});

test('/run: a command without room for a copy is told to ask again when its time to wait is up, its sandbox still busy', async () => {
  const r = setup({ withBusy: true, copyMost: 2.5e6 });
  for (const session of ['chat-1', 'chat-2', 'chat-3']) await r.ask('/run', { owner: ANN, session, command: 'sleep 85' });
  await settle();
  const one = await r.ask('/run', { owner: ANN, session: 'chat-1', command: 'a', files: [fileOf(1)] });
  const two = await r.ask('/run', { owner: ANN, session: 'chat-2', command: 'b', files: [fileOf(2)] }); await settle();
  const three = await r.ask('/run', { owner: ANN, session: 'chat-3', command: 'c', files: [fileOf(3)], timeout: 80 }); await settle();
  assert.deepEqual([one.answer, one.bodyDone, two.answer, two.bodyDone], [null, 1, null, 1]);
  assert.deepEqual([three.answer, three.bodyDone], [null, 1], 'no room: it waits without its files');
  const [ms, timeUp] = r.waits[r.waits.length - 1];
  assert.equal(ms, 10000, 'it waits as long as the command could still run in full afterwards');
  timeUp(); await three.done;
  assert.deepEqual(three.answer, ['json', 200, NOT_YET]);
  assert.equal(r.asked.some(a => a[0] === 'run' && a[1] === 'c'), false);
});

test('/run: a command whose body was small (files under 1 MB) waits for a busy sandbox as before, holding its files and taking no room', async () => {
  const r = setup({ withBusy: true, copyMost: 2.1e6 });
  for (const session of ['chat-1', 'chat-2', 'chat-3']) await r.ask('/run', { owner: ANN, session, command: 'sleep 85' });
  await settle();
  const big = await r.ask('/run', { owner: ANN, session: 'chat-1', command: 'big 1', files: [fileOf(1)] });
  const sent = [1, 2, 3].map(n => fileOf(10 + n, 70000)), small = [];
  for (const [n, f] of sent.entries()) small.push(await r.ask('/run', { owner: ANN, session: 'chat-2', command: 'small ' + n, files: [f] }));
  const big2 = await r.ask('/run', { owner: ANN, session: 'chat-3', command: 'big 2', files: [fileOf(2)] }); await settle();
  assert.deepEqual(small.map(s => [s.answer, s.bodyDone]), [[null, 0], [null, 0], [null, 0]], 'no copy, and no turn to give back');
  assert.deepEqual([big.bodyDone, big2.answer, big2.bodyDone], [1, null, 1], 'the small ones took no room of the copies');
  r.runs[1].end({ exit: 0 }); await settle();
  assert.equal(r.runs[3].b.files[0], sent[0], 'its files as they came');
});

test('/run: without knowing which sandboxes have work, a command with files waits as before, holding its files', async () => {
  const r = setup(), b = { owner: ANN, session: 'chat-1' };
  await r.ask('/run', { ...b, command: 'sleep 85' }); await settle();
  const sent = fileOf(1), waiting = await r.ask('/run', { ...b, command: 'cat f1', files: [sent] }); await settle();
  assert.deepEqual([waiting.answer, waiting.bodyDone], [null, 0]);
  r.runs[0].end({}); await settle();
  assert.equal(r.runs[1].b.files[0], sent, 'the files as they came');
});

// A command that gave up waiting never runs, but its place in its sandbox's line stays taken until the command before it
// ends (queue.js), and with it what it would have run. The page asks again about every 21.5 seconds, each time with a
// fresh copy of its files: a given-up command lets its files go, so that the copies of the tries before do not pile up
// in memory behind a long command.
test('/run: a command with files that gives up waiting lets its files go, so that tries again and again hold no copies', async () => {
  const r = setup({ withBusy: true, copyMost: 2.5e6 }), b = { owner: ANN, session: 'chat-1' };
  await r.ask('/run', { ...b, command: 'sleep 85' }); await settle();
  for (const n of [1, 2, 3, 4]) {
    const body = { ...b, command: 'cat f' + n, files: [fileOf(n)] }, attempt = await r.ask('/run', body); await settle();
    assert.deepEqual([attempt.answer, attempt.bodyDone], [null, 1], 'try ' + n + ' waits with a copy of its files');
    r.waits[r.waits.length - 1][1](); await attempt.done;
    assert.deepEqual(attempt.answer, ['json', 200, NOT_YET]);
    assert.ok(body.files === null, 'try ' + n + ' lets its copy go once it gave up');      // (no Buffer in a failing assert: it is printed whole)
  }
  // A small body that gives up lets its files go too.
  const small = { ...b, command: 'cat small', files: [fileOf(9, 70000)] }, attempt = await r.ask('/run', small); await settle();
  assert.equal(attempt.bodyDone, 0);
  r.waits[r.waits.length - 1][1](); await attempt.done;
  assert.deepEqual(attempt.answer, ['json', 200, NOT_YET]);
  assert.ok(small.files === null, 'a small body that gave up lets its files go');
  r.runs[0].end({ exit: 0 }); await settle();
  assert.deepEqual(r.asked.filter(a => a[0] === 'run').map(a => a[1]), ['sleep 85'], 'none of the tries runs later');
  assert.equal(r.busy.has(boxName(ANN, aSpec(), 'chat-1')), false);
});
