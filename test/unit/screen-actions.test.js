'use strict';
// The actions of the screen of a paired device (web/app/paired/actions.js; design device-control §4.4, §1.6, §1.7),
// checked without a browser: Claude's computer toolset and the neutral screen tool read as one set of actions, the
// screen calls of a round as one batch for the device, what each action says in its step and in a question, and what
// the page refuses before anything goes to the device.
//   node --test test/unit/screen-actions.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('path'), { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..');
const load = () => import(pathToFileURL(path.join(ROOT, 'web', 'app', 'paired', 'actions.js')).href);

// A call of a member of the toolset, as chat/formats/anthropic.js hands it on, and a call of the neutral screen tool.
const member = (name, input = {}, id = 'toolu_' + name) => ({ id, name, input, toolset: 'computer' });
const screen = (action, input = {}, id = 'call_' + action) => ({ id, name: 'screen', input: { action, ...input } });
const run = (command, id = 'toolu_run') => ({ id, name: 'run_command', input: { command } });

test('toolset calls and screen calls normalize to the same actions', async () => {
  const { normalize, ACTIONS, isScreenCall } = await load();
  const inputs = {
    screenshot: {}, cursor_position: {}, zoom: { region: [0, 0, 400, 300] },
    left_click: { coordinate: [412, 300] }, right_click: { coordinate: [10, 20], text: 'shift' }, middle_click: { coordinate: [1, 2] },
    double_click: { coordinate: [5, 6] }, triple_click: { coordinate: [7, 8] }, left_click_drag: { start_coordinate: [10, 20], coordinate: [30, 40] },
    mouse_move: { coordinate: [412, 300] }, scroll: { scroll_direction: 'down', scroll_amount: 3, coordinate: [400, 400] },
    type: { text: 'hello world' }, key: { text: 'ctrl+s' }, wait: { duration: 2 },
  };
  assert.deepEqual(Object.keys(ACTIONS).sort(), Object.keys(inputs).sort(), 'the fourteen actions of design 4.4: the members of the toolset Sleutel leaves on');
  for (const [action, input] of Object.entries(inputs)) {
    const a = normalize(member(action, input)), b = normalize(screen(action, input));
    assert.deepEqual(a, b, action);
    assert.deepEqual(a, { action, kind: ACTIONS[action], ...input }, `${action}: the toolset's own names and inputs`);
  }
  assert.deepEqual(Object.values(ACTIONS).filter((v, i, all) => all.indexOf(v) === i).sort(), ['input', 'none', 'screen']);
  assert.equal(ACTIONS.screenshot, 'screen'); assert.equal(ACTIONS.zoom, 'screen'); assert.equal(ACTIONS.type, 'input'); assert.equal(ACTIONS.wait, 'none');
  // What an action does not take is not passed on, and a number of pixels is a whole number.
  assert.deepEqual(normalize(screen('screenshot', { coordinate: [1, 2], text: 'x' })), { action: 'screenshot', kind: 'screen' });
  assert.deepEqual(normalize(member('left_click', { coordinate: [412.4, 299.6] })), { action: 'left_click', kind: 'input', coordinate: [412, 300] });
  assert.deepEqual(normalize(member('left_click', {})), { action: 'left_click', kind: 'input' }, 'a click without a point clicks where the pointer is');
  // Android's text of the screen is a tool of its own.
  assert.deepEqual(normalize({ id: 'call_t', name: 'screen_text', input: {} }), { action: 'screen_text', kind: 'screen' });
  // A call that is no screen call is none of this.
  assert.equal(normalize(run('ls')), null);
  assert.deepEqual([member('screenshot'), screen('type', { text: 'x' }), { name: 'screen_text', input: {} }, run('ls'), { name: 'other', input: {} }].map(isScreenCall), [true, true, true, false, false]);
  // The members Sleutel turns off, an action the tool has not, and inputs it cannot use are refused with a text.
  for (const off of ['left_mouse_down', 'left_mouse_up', 'hold_key']) {
    assert.match(normalize(member(off, { coordinate: [1, 2] })).error, /^Not done: Sleutel does not hold a button or a key between actions\./, off);
    assert.match(normalize(screen(off)).error, /^Not done:/, off);
  }
  assert.equal(normalize(screen('paint')).error, 'Not done: the screen tool has no action “paint”.');
  assert.equal(normalize(screen('')).error, 'Not done: the screen tool has no action “”.');
  assert.match(normalize(member('mouse_move', {})).error, /^Not done: mouse_move needs coordinate/);
  assert.match(normalize(member('left_click_drag', { coordinate: [3, 4] })).error, /^Not done: left_click_drag needs start_coordinate/);
  assert.match(normalize(member('left_click', { coordinate: [1] })).error, /^Not done: coordinate is \[x, y\]/);
  assert.match(normalize(member('left_click', { coordinate: ['a', 2] })).error, /^Not done: coordinate is \[x, y\]/);
  assert.match(normalize(member('zoom', { region: [10, 10, 5, 50] })).error, /^Not done: zoom needs region/);
  assert.match(normalize(member('scroll', { scroll_direction: 'sideways', scroll_amount: 2 })).error, /^Not done: scroll_direction is up, down, left or right/);
  assert.match(normalize(member('scroll', { scroll_direction: 'up', scroll_amount: 21 })).error, /^Not done: scroll_amount is a whole number from 1 to 20/);
  assert.deepEqual(normalize(member('scroll', { scroll_direction: 'up' })), { action: 'scroll', kind: 'input', scroll_direction: 'up' }, 'the device scrolls its own amount');
  assert.match(normalize(member('type', {})).error, /^Not done: type needs text/);
  assert.equal(normalize(member('type', { text: 'x'.repeat(2001) })).error, 'Not done: one type action types at most 2,000 characters. Split the text over several actions.');
  assert.deepEqual(normalize(member('type', { text: 'x'.repeat(2000) })).text.length, 2000);
  assert.match(normalize(member('key', { text: '' })).error, /^Not done: key needs text/);
  assert.equal(normalize(member('wait', { duration: 11 })).error, 'Not done: a wait lasts at most 10 seconds.');
  assert.match(normalize(member('wait', {})).error, /^Not done: wait needs duration/);
});

test('consecutive screen calls of a round are one batch; a run_command splits it', async () => {
  const { batchesOf, jobOf, normalize, BATCH_MAX } = await load();
  const calls = [member('screenshot'), member('left_click', { coordinate: [1, 2] }), member('type', { text: 'hi' }), run('ls'), member('key', { text: 'Return' }), member('screenshot', {}, 'toolu_s2')];
  assert.deepEqual(batchesOf(calls), [{ screen: true, calls: [0, 1, 2] }, { screen: false, calls: [3] }, { screen: true, calls: [4, 5] }]);
  assert.deepEqual(batchesOf([screen('screenshot'), screen('wait', { duration: 1 })]), [{ screen: true, calls: [0, 1] }], 'the neutral tool batches the same way');
  assert.deepEqual(batchesOf([run('a'), run('b')]), [{ screen: false, calls: [0] }, { screen: false, calls: [1] }], 'commands run one by one, as before');
  assert.deepEqual(batchesOf([]), []);
  // The server keeps the results of at most 100 steps of a batch (api/lib/paired.js resultFrom): a longer run is cut.
  const many = Array.from({ length: BATCH_MAX + 3 }, (_, i) => member('wait', { duration: 1 }, 'toolu_w' + i));
  assert.equal(BATCH_MAX, 100);
  assert.deepEqual(batchesOf(many).map(b => b.calls.length), [100, 3]);
  // The job a batch is (clients/protocol/PROTOCOL.md: act.do batch with space and steps): each step names its action in
  // do, as the server's activity log reads it (api/lib/audit.js ENTRIES.paired), with the toolset's name of the action,
  // without the kind (the device decides each step's kind itself), in the pixels of the last screenshot.
  const steps = calls.slice(0, 3).map(normalize);
  assert.deepEqual(jobOf(steps, [1456, 819]), { do: 'batch', space: [1456, 819], steps: [{ do: 'screenshot' }, { do: 'left_click', coordinate: [1, 2] }, { do: 'type', text: 'hi' }] });
  assert.deepEqual(jobOf(steps.slice(1), null), { do: 'batch', steps: [{ do: 'left_click', coordinate: [1, 2] }, { do: 'type', text: 'hi' }] }, 'before any screenshot the device keeps its own');
  assert.deepEqual(jobOf([normalize(member('screenshot'))], [1456, 819]), { do: 'screenshot' }, 'a screenshot alone is the protocol\'s own job, which makes a new space');
  assert.ok(!Object.isFrozen(steps[0]) && steps[0].kind === 'screen', 'the steps it was given are not changed');
});

test('each action is described for the step and the question, typing as its length only in the stored step', async () => {
  const { describe, normalize } = await load();
  const d = (call, app) => describe(normalize(call), { name: 'Laptop', app });
  // The step: its label and the line under it (design 1.7), without the app and with it once the device named it.
  const cases = [
    [member('screenshot'), 'Looked at the screen of “Laptop”', '', 'Take a screenshot'],
    [member('zoom', { region: [0, 0, 400, 300] }), 'Zoomed in on the screen of “Laptop”', 'on 0, 0 to 400, 300', 'Look closer at 0, 0 to 400, 300'],
    [member('cursor_position'), 'Looked where the pointer is on “Laptop”', '', 'Say where the pointer is'],
    [member('left_click', { coordinate: [412, 300] }), 'Clicked on “Laptop”', 'at 412, 300', 'Click at 412, 300'],
    [member('left_click', {}), 'Clicked on “Laptop”', 'where the pointer is', 'Click where the pointer is'],
    [member('right_click', { coordinate: [10, 20], text: 'shift' }), 'Right-clicked on “Laptop”', 'at 10, 20 with shift', 'Right-click at 10, 20 with shift'],
    [member('middle_click', { coordinate: [1, 2] }), 'Middle-clicked on “Laptop”', 'at 1, 2', 'Middle-click at 1, 2'],
    [member('double_click', { coordinate: [5, 6] }), 'Double-clicked on “Laptop”', 'at 5, 6', 'Double-click at 5, 6'],
    [member('triple_click', { coordinate: [7, 8] }), 'Triple-clicked on “Laptop”', 'at 7, 8', 'Triple-click at 7, 8'],
    [member('left_click_drag', { start_coordinate: [10, 20], coordinate: [30, 40] }), 'Dragged on “Laptop”', 'from 10, 20 to 30, 40', 'Drag from 10, 20 to 30, 40'],
    [member('mouse_move', { coordinate: [412, 300] }), 'Moved the mouse on “Laptop”', 'to 412, 300', 'Move the mouse to 412, 300'],
    [member('scroll', { scroll_direction: 'down', scroll_amount: 3, coordinate: [400, 400] }), 'Scrolled on “Laptop”', 'down 3 at 400, 400', 'Scroll down 3 at 400, 400'],
    [member('scroll', { scroll_direction: 'up' }), 'Scrolled on “Laptop”', 'up', 'Scroll up'],
    [member('type', { text: 'hello world' }), 'Typed on “Laptop”', '11 characters', 'Type 11 characters: hello world'],
    [member('type', { text: 'é' }), 'Typed on “Laptop”', '1 character', 'Type 1 character: é'],
    [member('key', { text: 'ctrl+s' }), 'Pressed keys on “Laptop”', 'ctrl+s', 'Press ctrl+s'],
    [member('key', { text: 'Return', repeat: 5 }), 'Pressed keys on “Laptop”', 'Return, 5 times', 'Press Return 5 times'],
    [member('wait', { duration: 2 }), 'Waited on “Laptop”', '2 seconds', 'Wait 2 seconds'],
    [member('wait', { duration: 1 }), 'Waited on “Laptop”', '1 second', 'Wait 1 second'],
    [{ name: 'screen_text', input: {} }, 'Read the screen of “Laptop”', '', 'Read the text and buttons of the screen'],
  ];
  for (const [call, label, sub, ask] of cases) assert.deepEqual(d(call), { label, sub, ask }, `${call.name} ${JSON.stringify(call.input)}`);
  // With the app the device named (design 1.6: "1. Click at 412, 300, in Firefox", "2. Type 11 characters into Firefox:
  // hello world", "3. Press Return in Firefox"; 1.7: "at 412, 300 in Settings", "11 characters into Settings").
  assert.deepEqual(d(member('left_click', { coordinate: [412, 300] }), 'Firefox'), { label: 'Clicked on “Laptop”', sub: 'at 412, 300 in Firefox', ask: 'Click at 412, 300, in Firefox' });
  assert.deepEqual(d(member('type', { text: 'hello world' }), 'Firefox'), { label: 'Typed on “Laptop”', sub: '11 characters into Firefox', ask: 'Type 11 characters into Firefox: hello world' });
  assert.deepEqual(d(member('key', { text: 'Return' }), 'Firefox'), { label: 'Pressed keys on “Laptop”', sub: 'Return in Firefox', ask: 'Press Return in Firefox' });
  assert.deepEqual(d(member('screenshot'), 'Firefox').ask, 'Take a screenshot', 'a screenshot is of the whole screen, not of an app');
  // What is typed is in the question (it is the person's own device), never in what the step keeps.
  const typed = 'my secret plan for Friday';
  const said = d(member('type', { text: typed }));
  assert.ok(!JSON.stringify({ label: said.label, sub: said.sub }).includes(typed), 'the stored step keeps only how many characters were typed');
  assert.ok(said.ask.endsWith(': ' + typed));
  // Characters are counted as the device's question counts them: by code point.
  assert.equal(d(member('type', { text: '👍👍' })).sub, '2 characters');
});

test('coordinates outside the last shot are refused', async () => {
  const { outside, normalize } = await load();
  const at = (call, space) => outside(normalize(call), space);
  const SHOT = [1456, 819];
  assert.equal(at(member('left_click', { coordinate: [1600, 300] }), SHOT), 'Not done: 1600, 300 is outside the last screenshot (1456×819).');
  assert.equal(at(member('left_click', { coordinate: [300, 819] }), SHOT), 'Not done: 300, 819 is outside the last screenshot (1456×819).', 'the last pixel is 818');
  assert.equal(at(member('left_click', { coordinate: [1455, 818] }), SHOT), '');
  assert.equal(at(member('left_click', { coordinate: [0, 0] }), SHOT), '');
  assert.equal(at(member('left_click', { coordinate: [-1, 5] }), SHOT), 'Not done: -1, 5 is outside the last screenshot (1456×819).');
  assert.equal(at(member('left_click_drag', { start_coordinate: [2000, 10], coordinate: [30, 40] }), SHOT), 'Not done: 2000, 10 is outside the last screenshot (1456×819).');
  assert.equal(at(member('left_click_drag', { start_coordinate: [20, 10], coordinate: [30, 900] }), SHOT), 'Not done: 30, 900 is outside the last screenshot (1456×819).');
  assert.equal(at(member('scroll', { scroll_direction: 'down', coordinate: [1456, 10] }), SHOT), 'Not done: 1456, 10 is outside the last screenshot (1456×819).');
  assert.equal(at(member('mouse_move', { coordinate: [1, 1] }), SHOT), '');
  // A region runs up to the edge of the shot, not past it.
  assert.equal(at(member('zoom', { region: [0, 0, 1456, 819] }), SHOT), '');
  assert.equal(at(member('zoom', { region: [100, 100, 1500, 400] }), SHOT), 'Not done: 1500, 400 is outside the last screenshot (1456×819).');
  // Actions without a point have nothing to check.
  for (const c of [member('screenshot'), member('type', { text: 'x' }), member('key', { text: 'a' }), member('left_click', {}), member('wait', { duration: 1 })]) assert.equal(at(c, SHOT), '', c.name);
  // Before the page has seen a screenshot of this chat on the device, the device knows its last one and decides; only
  // what is outside every screen is refused here.
  assert.equal(at(member('left_click', { coordinate: [5000, 5000] }), null), '');
  assert.equal(at(member('left_click', { coordinate: [-3, 5] }), null), 'Not done: -3, 5 is outside the screen.');
});

test('key repeat 1 to 100 is passed on; above 100 is refused with its text', async () => {
  const { normalize, REPEAT_MAX } = await load();
  assert.equal(REPEAT_MAX, 100);
  for (const n of [1, 2, 50, 100]) {
    assert.deepEqual(normalize(member('key', { text: 'Down', repeat: n })), { action: 'key', kind: 'input', text: 'Down', repeat: n }, `toolset, ${n}`);
    assert.deepEqual(normalize(screen('key', { text: 'Down', repeat: n })), { action: 'key', kind: 'input', text: 'Down', repeat: n }, `screen tool, ${n}`);
  }
  assert.deepEqual(normalize(member('key', { text: 'Down' })), { action: 'key', kind: 'input', text: 'Down' }, 'without repeat: once, as the device does it');
  for (const n of [101, 1000]) {
    assert.deepEqual(normalize(member('key', { text: 'Down', repeat: n })), { error: 'Not done: a key can be repeated at most 100 times in one action.' }, `${n}`);
    assert.deepEqual(normalize(screen('key', { text: 'Down', repeat: n })), { error: 'Not done: a key can be repeated at most 100 times in one action.' }, `${n}`);
  }
  for (const n of [0, -2, 2.5, '3']) assert.equal(normalize(member('key', { text: 'Down', repeat: n })).error, 'Not done: repeat is a whole number from 1 to 100.', String(n));
  // repeat belongs to key alone.
  assert.deepEqual(normalize(member('type', { text: 'a', repeat: 5 })), { action: 'type', kind: 'input', text: 'a' });
});
