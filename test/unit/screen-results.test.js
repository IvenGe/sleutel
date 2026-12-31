'use strict';
// What the screen of a paired device gives back to the model and says in its steps (web/app/paired/run.js
// screenOutcomes, web/app/paired/actions.js; design device-control 1.7, 2.3, 2.4, 4.3, 4.6), checked without a browser:
// a screenshot, a batch that ran, one that a No or a changed app ended, and a job the device never ran.
//   node --test test/unit/screen-results.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..');
const run = () => import(pathToFileURL(path.join(ROOT, 'web', 'app', 'paired', 'run.js')).href);
const actions = () => import(pathToFileURL(path.join(ROOT, 'web', 'app', 'paired', 'actions.js')).href);
const { png } = require('../helpers/fake-device');
// Real pictures: the page reads the size of a picture from its bytes, and sends none whose size is not the one it says.
const PIC = { type: 'image/png', data: png(1456, 819), w: 1456, h: 819 };
const CTX = { name: 'Laptop', shown: 'Laptop', toolset: false, at: t => `T${t}` };
const click = (x, y) => ({ action: 'left_click', kind: 'input', coordinate: [x, y] });
const typed = text => ({ action: 'type', kind: 'input', text });
const shot = { action: 'screenshot', kind: 'screen' };
const texts = list => list.map(o => o.text);

test('a screenshot and a batch that ran: the picture with its words, OK or Done. for the actions, and where the pointer is', async () => {
  const { screenOutcomes } = await run();
  const [one] = screenOutcomes([shot], { status: 'done', decision: 'once', image: PIC }, CTX);
  assert.deepStrictEqual(one, { text: 'Screenshot of “Laptop”, 1456×819.', error: false, picture: PIC, px: [1456, 819], label: 'Looked at the screen of “Laptop”', line: '' });
  const steps = [click(412, 300), typed('hello world'), { action: 'key', kind: 'input', text: 'Return' }, { action: 'cursor_position', kind: 'screen' }, shot];
  const r = { status: 'done', decision: 'once', steps: [{ status: 'done' }, { status: 'done' }, { status: 'done' }, { status: 'done', text: '412, 300' }, { status: 'done', image: PIC }] };
  // The neutral tool says Done.; Claude's toolset wants OK (claude-api shared/tool-use-concepts.md:425).
  assert.deepStrictEqual(texts(screenOutcomes(steps, r, CTX)), ['Done.', 'Done.', 'Done.', '412, 300', 'Screenshot of “Laptop”, 1456×819.']);
  assert.deepStrictEqual(texts(screenOutcomes(steps, r, { ...CTX, toolset: true })), ['OK', 'OK', 'OK', '412, 300', 'Screenshot of “Laptop”, 1456×819.']);
  const out = screenOutcomes(steps, r, CTX);
  assert.deepStrictEqual(out.map(o => o.label), ['Clicked on “Laptop”', 'Typed on “Laptop”', 'Pressed keys on “Laptop”', 'Looked where the pointer is on “Laptop”', 'Looked at the screen of “Laptop”']);
  assert.ok(out.every(o => o.error === false));
  // A zoom brings its picture too, and says that the coordinates stay those of the last screenshot.
  const [z] = screenOutcomes([{ action: 'zoom', kind: 'screen', region: [0, 0, 400, 300] }], { status: 'done', decision: 'once', steps: [{ status: 'done', image: { ...PIC, data: png(800, 600), w: 800, h: 600 } }] }, CTX);
  assert.strictEqual(z.text, 'A closer look at 0, 0 to 400, 300 of the screen of “Laptop”, 800×600. Coordinates stay those of the last screenshot.');
  assert.deepStrictEqual([z.picture.w, z.px], [800, undefined], 'a zoom does not change the space of the coordinates');
  // A screenshot without its picture did not come back.
  const [none] = screenOutcomes([shot], { status: 'done', decision: 'once' }, CTX);
  assert.deepStrictEqual([none.text, none.error, none.picture], ['Not done: the device “Laptop” sent no picture. Take a new screenshot.', true, null]);
});

test('a No ends the batch: the step that asked gets the refusal, the later ones that they were not done', async () => {
  const { screenOutcomes } = await run();
  const { TOOLSET_LATER } = await import(pathToFileURL(path.join(ROOT, 'web', 'app', 'chat', 'formats', 'shared.js')).href);
  const steps = [click(10, 20), typed('hello'), { action: 'key', kind: 'input', text: 'Return' }];
  // As the device posts it (vectors/batch.json): the steps up to the one that ended it; the rest are not done.
  const denied = { status: 'denied', decision: null, steps: [{ status: 'done' }, { status: 'denied' }] };
  const out = screenOutcomes(steps, denied, CTX);
  assert.deepStrictEqual(texts(out), ['Done.',
    'The user did not allow this on the device “Laptop”. Do not try the same thing in another way. Go on without it, or ask the user what they would like instead.',
    'Not done: an earlier action in this turn was not allowed.']);
  assert.deepStrictEqual(out.map(o => o.error), [false, true, true]);
  assert.deepStrictEqual(out.map(o => o.label), ['Clicked on “Laptop”', 'Not allowed on “Laptop”', 'Not done on “Laptop”']);
  assert.strictEqual(out[1].line, 'You did not allow it on the device');
  // The toolset's later calls get its own words (the format puts them in as well).
  assert.deepStrictEqual(texts(screenOutcomes(steps, denied, { ...CTX, toolset: true })).slice(1), [out[1].text, TOOLSET_LATER]);
  // Nobody answered: a No, with the text of §2.4, which the page counts.
  const late = screenOutcomes(steps, { status: 'timeout', decision: null, steps: [{ status: 'done' }, { status: 'timeout' }] }, CTX);
  assert.strictEqual(late[1].text, 'Not done: nobody answered the question on the device “Laptop” in time. Tell the user they can answer on the device, or allow this chat for a while.');
  assert.deepStrictEqual(late.map(o => !!o.timeout), [false, true, false]);
  // Under the mask the model knows the device by its placeholder; the step says its name.
  const masked = screenOutcomes(steps, denied, { ...CTX, name: '⟦NAME-1⟧' });
  assert.match(masked[1].text, /on the device “⟦NAME-1⟧”\./);
  assert.strictEqual(masked[1].label, 'Not allowed on “Laptop”');
});

test('a refused step stops the batch with its own text: a changed app, the client\'s own window, a take-over, a kind that is off', async () => {
  const { screenOutcomes } = await run();
  const steps = [typed('ls'), { action: 'key', kind: 'input', text: 'Return' }, shot];
  const changed = screenOutcomes(steps, { status: 'refused', reason: 'changed', decision: 'once', steps: [{ status: 'done' }, { status: 'refused', reason: 'changed', text: 'Terminal' }] }, CTX);
  assert.strictEqual(changed[1].text, 'Stopped before step 2: the app in front on “Laptop” is now “Terminal”, not the one the user allowed. Take a new screenshot; the next actions ask again.');
  assert.strictEqual(changed[1].label, 'The screen changed on “Laptop”');
  assert.strictEqual(changed[2].text, 'Not done: an earlier action in this turn failed or was not allowed.');
  // A click names the app at its point; without the device's words it says what it knows.
  const [, at] = screenOutcomes([shot, click(5, 5)], { status: 'refused', reason: 'changed', steps: [{ status: 'done', image: PIC }, { status: 'refused', reason: 'changed' }] }, CTX);
  assert.strictEqual(at.text, 'Stopped before step 2: the app at that point on “Laptop” is not the one the user allowed. Take a new screenshot; the next actions ask again.');
  const said = (reason, step = click(1, 1), text) => screenOutcomes([step], { status: 'refused', reason, steps: [{ status: 'refused', reason, ...(text ? { text } : {}) }] }, CTX)[0];
  assert.deepStrictEqual([said('own').text, said('own').label], ['Not done: that is a window of the Sleutel client itself, which Sleutel never clicks or types in. Only the user answers it.', 'Not in Sleutel\'s own window']);
  assert.deepStrictEqual([said('takeover').text, said('takeover').label], ['Stopped: the user took over the mouse or keyboard on “Laptop”. Take a new screenshot before you go on, or ask the user.', 'You took over on “Laptop”']);
  assert.strictEqual(said('blanked', click(1, 1), '1Password').text, 'Not done: the user does not let Sleutel use “1Password” on this device.');
  assert.strictEqual(said('terminal', typed('ls'), 'Terminal').text, 'Not done: typing into “Terminal” would run commands, and running commands is turned off on the device “Laptop”.');
  assert.strictEqual(said('batch-time').text, 'Stopped: these actions on “Laptop” ran longer than 60 seconds.');
  assert.strictEqual(said('server-lost').text, 'Stopped: “Laptop” could not reach Sleutel\'s server, so the actions stopped.');
  assert.strictEqual(said('elevated').text, 'Not done: the window there on “Laptop” runs as administrator (or Windows shows a security prompt), and Sleutel cannot use the mouse or keyboard there. Ask the user to do this step themselves.');
  // Off: the kind of the step that met it.
  assert.strictEqual(said('off', shot).text, 'Not done: seeing the screen is turned off on the device “Laptop”. Only the user can turn it on, on the device itself.');
  assert.strictEqual(said('off', typed('x')).text, 'Not done: using the mouse and keyboard is turned off on the device “Laptop”. Only the user can turn it on, on the device itself.');
  assert.strictEqual(said('locked').text, 'Not done: the screen of “Laptop” is locked. Only the user can unlock it.');
});

// A device that cannot tell whether its screen is locked refuses the mouse and keyboard as locked, with words that say
// so (PROTOCOL.md, A batch): the page tells that apart from a screen that is locked, which only the user can unlock.
test('a locked screen, and a screen the device cannot tell is locked, each say what they are', async () => {
  const { screenOutcomes, refusalOf } = await run();
  const TELL = 'the client cannot tell whether the screen is locked, so it does not use the mouse and keyboard';
  const [locked] = screenOutcomes([click(1, 1)], { status: 'refused', reason: 'locked', steps: [{ status: 'refused', reason: 'locked' }] }, CTX);
  assert.deepStrictEqual([locked.label, locked.line, locked.text], ['The screen of “Laptop” is locked', 'The screen is locked', 'Not done: the screen of “Laptop” is locked. Only the user can unlock it.']);
  const [unknown, later] = screenOutcomes([typed('hi'), shot], { status: 'refused', reason: 'locked', words: TELL, steps: [{ status: 'refused', reason: 'locked', words: TELL }] }, CTX);
  assert.deepStrictEqual([unknown.label, unknown.line, unknown.text, unknown.error], ['Not done on “Laptop”', 'The device cannot tell whether its screen is locked',
    'Not done: the device “Laptop” cannot tell whether its screen is locked, so it does not use the mouse and keyboard. Tell the user.', true]);
  assert.strictEqual(later.text, 'Not done: an earlier action in this turn failed or was not allowed.');
  // A job refused whole for it (no steps) says the same; the model knows the device by its name under the mask.
  const [whole] = screenOutcomes([click(1, 1)], { status: 'refused', reason: 'locked', words: TELL }, { ...CTX, name: '⟦NAME-1⟧' });
  assert.deepStrictEqual([whole.label, whole.line, whole.text], ['Not done on “Laptop”', 'The device cannot tell whether its screen is locked',
    'Not done: the device “⟦NAME-1⟧” cannot tell whether its screen is locked, so it does not use the mouse and keyboard. Tell the user.']);
  assert.deepStrictEqual(refusalOf({ status: 'refused', reason: 'locked', words: TELL }, { name: 'Laptop' }), { label: 'Not done on “Laptop”', error: 'The device cannot tell whether its screen is locked',
    text: 'Not done: the device “Laptop” cannot tell whether its screen is locked, so it does not use the mouse and keyboard. Tell the user.' });
  // Other words of a locked screen keep its text.
  assert.deepStrictEqual(refusalOf({ status: 'refused', reason: 'locked', words: 'the screen is locked' }, { name: 'Laptop' }), { label: 'The screen of “Laptop” is locked', error: 'The screen is locked',
    text: 'Not done: the screen of “Laptop” is locked. Only the user can unlock it.' });
});

// The device says in its own words why it could not do a step, or why it did not take a batch (PROTOCOL.md, A batch;
// api/lib/paired.js resultFrom passes them on): the step and the model get them, as text, marked as the device's words
// (sandbox/tool.js hides secrets in them and masks them under the privacy mask). Without words the text stays as it was.
test('a step the device could not do, or a batch it did not take, says why in the device\'s own words', async () => {
  const { screenOutcomes } = await run();
  const steps = [click(10, 20), { action: 'key', kind: 'input', text: 'Return' }, shot];
  const KEYS = 'a key can be repeated at most 100 times in one action.';
  const failed = screenOutcomes(steps, { status: 'failed', decision: null, steps: [{ status: 'done' }, { status: 'failed', words: KEYS }] }, CTX);
  assert.deepStrictEqual(failed[1], { text: `Not done on “Laptop”: ${KEYS}`, error: true, picture: null, label: 'Not done on “Laptop”', line: KEYS, words: true });
  assert.strictEqual(failed[2].text, 'Not done: an earlier action in this turn failed or was not allowed.');
  // A batch refused whole (no step done) for a key repeated too often, or for a step the device does not take.
  for (const reason of ['too-many-keys', 'bad-job']) {
    const words = `Action 2: ${KEYS}`;
    const [first, second] = screenOutcomes(steps.slice(0, 2), { status: 'refused', reason, words }, CTX);
    assert.deepStrictEqual(first, { text: `Not done on “Laptop”: ${words}`, error: true, picture: null, label: 'Not done on “Laptop”', line: words, words: true }, reason);
    assert.strictEqual(second.text, 'Not done: an earlier action in this turn failed or was not allowed.', reason);
  }
  // The words are trimmed and cut to 300 characters; they are text, never read as markup.
  const long = `  <b>${'x'.repeat(400)}</b>  `;
  const [cut] = screenOutcomes([click(1, 1)], { status: 'failed', steps: [{ status: 'failed', words: long }] }, CTX);
  assert.strictEqual(cut.line, long.trim().slice(0, 300));
  assert.strictEqual(cut.text, `Not done on “Laptop”: ${long.trim().slice(0, 300)}`);
  // A screenshot the device could not take (it cannot read where the windows are) says so too.
  const [blind] = screenOutcomes([shot], { status: 'failed', decision: null, words: 'the client cannot read where the windows are' }, CTX);
  assert.deepStrictEqual([blind.label, blind.line, blind.text], ['Not done on “Laptop”', 'the client cannot read where the windows are', 'Not done on “Laptop”: the client cannot read where the windows are']);
  // Under the mask the model knows the device by its placeholder; the step says its name.
  const [masked] = screenOutcomes([click(1, 1)], { status: 'failed', steps: [{ status: 'failed', words: KEYS }] }, { ...CTX, name: '⟦NAME-1⟧' });
  assert.deepStrictEqual([masked.label, masked.text], ['Not done on “Laptop”', `Not done on “⟦NAME-1⟧”: ${KEYS}`]);
  // Without words (or only spaces), a failed step keeps today's text.
  for (const words of [undefined, '   ']) {
    const [plain] = screenOutcomes([click(1, 1)], { status: 'failed', steps: [{ status: 'failed', ...(words ? { words } : {}) }] }, CTX);
    assert.deepStrictEqual([plain.label, plain.line, plain.text, plain.words], ['Not done on “Laptop”', 'The device did not run it', 'Not done: the device “Laptop” did not run this. Tell the user.', words ? true : undefined]);
  }
  const [many] = screenOutcomes([click(1, 1)], { status: 'refused', reason: 'too-many-keys' }, CTX);
  assert.deepStrictEqual([many.line, many.text], ['The device did not run it (too-many-keys)', 'Not done: the device “Laptop” did not run this (too-many-keys). Tell the user.']);
  // A refusal with its own text keeps it, words or not.
  const [own] = screenOutcomes([click(1, 1)], { status: 'refused', reason: 'own', steps: [{ status: 'refused', reason: 'own', words: 'a window of this client' }] }, CTX);
  assert.strictEqual(own.label, 'Not in Sleutel\'s own window');
});

test('a job the device did not run: the first call says why, the others that they were not done', async () => {
  const { screenOutcomes } = await run();
  const steps = [click(1, 2), shot];
  const off = screenOutcomes(steps, { status: 'offline', seen: 7 }, CTX);
  assert.deepStrictEqual(texts(off), ['Not done: the device “Laptop” is not connected to Sleutel right now (last seen T7). Tell the user.', 'Not done: an earlier action in this turn failed or was not allowed.']);
  assert.deepStrictEqual(off.map(o => o.label), ['“Laptop” is offline', 'Not done on “Laptop”']);
  // A screenshot job the screen kind is off for: seeing the screen.
  const [seeing] = screenOutcomes([shot], { status: 'refused', reason: 'off' }, CTX);
  assert.strictEqual(seeing.text, 'Not done: seeing the screen is turned off on the device “Laptop”. Only the user can turn it on, on the device itself.');
  // A batch whose answer stops before a step without saying why: the job's own reason, else that it is not known.
  const short = screenOutcomes(steps, { status: 'stopped', reason: 'takeover', steps: [{ status: 'done' }] }, CTX);
  assert.strictEqual(short[1].text, 'Stopped: the user took over the mouse or keyboard on “Laptop”. Take a new screenshot before you go on, or ask the user.');
  const odd = screenOutcomes(steps, { status: 'done', steps: [{ status: 'done' }] }, CTX);
  assert.strictEqual(odd[1].text, 'Not done: the device “Laptop” did not say how this went. Take a new screenshot.');
});

test('which devices show their screen, the clearing setting of §4.3 and its refusal, and the cap of screenshots', async () => {
  const { showsScreen, clearingFor, clearingRefused, SHOTS_MAX, SHOTS_UNCLEARED, capText } = await actions();
  const dev = (terms, can) => ({ report: { terms: { commands: 'ask', screen: 'off', input: 'off', files: 'off', ...terms }, ...(can ? { can } : {}) } });
  assert.strictEqual(showsScreen(dev({ screen: 'ask' }, ['commands', 'screen', 'input'])), true);
  assert.strictEqual(showsScreen(dev({ input: 'allow' }, ['commands', 'screen', 'input'])), true);
  assert.strictEqual(showsScreen(dev({}, ['commands', 'screen', 'input'])), false, 'screen and input both off');
  assert.strictEqual(showsScreen(dev({ screen: 'ask' }, ['commands'])), false, 'a client that cannot see the screen (P4) does not show it');
  assert.strictEqual(showsScreen(dev({ screen: 'ask' })), true, 'a report without can goes by its terms');
  assert.strictEqual(showsScreen(null), false);
  assert.strictEqual(showsScreen({ report: null }), false);
  assert.deepStrictEqual(clearingFor(['run_command']), { edits: [{ type: 'clear_tool_uses_20250919', trigger: { type: 'input_tokens', value: 40000 }, keep: { type: 'tool_uses', value: 8 },
    clear_at_least: { type: 'input_tokens', value: 6000 }, exclude_tools: ['run_command'] }] });
  assert.strictEqual(clearingRefused(400, 'context_management: Extra inputs are not permitted'), true);
  assert.strictEqual(clearingRefused(400, 'The beta context-management-2025-06-27 is not available for this model.'), true);
  assert.strictEqual(clearingRefused(400, 'max_tokens: must be at most 64000'), false);
  assert.strictEqual(clearingRefused(500, 'context_management'), false);
  assert.deepStrictEqual([SHOTS_MAX, SHOTS_UNCLEARED], [50, 25]);
  assert.strictEqual(capText(50), 'Not done: this reply has taken 50 screenshots, the most one reply may take. Finish with what you have, or ask the user to go on in a new message.');
});

// The device says the size of each picture, in whose pixels the next coordinates are (design 4.4); the bytes say the size
// it really has. A picture whose bytes do not agree, or that is no picture of its type, is not sent: Claude refuses a
// screenshot over its limits in the middle of a reply (claude-api shared/vision-coordinates.md:44), and the coordinates
// would be off. Not an error: the device did the step and the later ones, which keep what they came to.
test('a picture whose bytes are not the size the device gave, or no picture at all, is not sent; the later steps keep theirs', async () => {
  const { screenOutcomes } = await run();
  const big = { type: 'image/png', data: png(1920, 1080), w: 1456, h: 819 };
  const [one, two] = screenOutcomes([shot, click(5, 5)], { status: 'done', decision: 'once', steps: [{ status: 'done', image: big }, { status: 'done' }] }, CTX);
  assert.deepStrictEqual(one, { text: 'Not sent: the screenshot from “Laptop” says it is 1456×819, but its picture is 1920×1080. Tell the user that the Sleutel client sent a screenshot whose size is wrong. The other actions of this turn went as their results say.',
    error: false, picture: null, label: 'No picture from “Laptop”', line: '', note: 'Not sent: the picture is not the size the device gave' });
  assert.deepStrictEqual([two.text, two.error, two.label], ['Done.', false, 'Clicked on “Laptop”']);
  const [bad] = screenOutcomes([shot], { status: 'done', decision: 'once', image: { type: 'image/png', data: 'iVBORw0KGgo=', w: 1456, h: 819 } }, CTX);
  assert.deepStrictEqual([bad.text, bad.error, bad.picture, bad.label, bad.note], ['Not sent: the screenshot from “Laptop” is no picture Sleutel can read. Tell the user that the Sleutel client sent a screenshot that cannot be read. The other actions of this turn went as their results say.',
    false, null, 'No picture from “Laptop”', 'Not sent: Sleutel cannot read the picture']);
  // A closer look the same; its words say it was a closer look.
  const [z] = screenOutcomes([{ action: 'zoom', kind: 'screen', region: [0, 0, 400, 300] }], { status: 'done', decision: 'once', steps: [{ status: 'done', image: { ...big, w: 800, h: 600 } }] }, CTX);
  assert.deepStrictEqual([z.text, z.error, z.picture], ['Not sent: the closer look from “Laptop” says it is 800×600, but its picture is 1920×1080. Tell the user that the Sleutel client sent a screenshot whose size is wrong. The other actions of this turn went as their results say.', false, null]);
});

// A stop the device makes while a step runs (its 60 seconds, the server lost, stopped there) may have clicked or typed in
// part: that step is marked stopped, as one the reply stopped is, so that the line above the steps says Stopped. A
// take-over says so itself and is not marked; the steps after it were not done.
test('a step the device stopped while it ran is marked stopped; a take-over and the later steps are not', async () => {
  const { screenOutcomes } = await run();
  const steps = [click(10, 20), typed('hello')];
  for (const reason of ['batch-time', 'server-lost', undefined]) {
    const out = screenOutcomes(steps, { status: 'stopped', decision: 'once', steps: [{ status: 'stopped', ...(reason ? { reason } : {}) }] }, CTX);
    assert.deepStrictEqual(out.map(o => !!o.stopped), [true, false], String(reason));
    assert.deepStrictEqual(out.map(o => o.error), [true, true], String(reason));
  }
  const later = screenOutcomes(steps, { status: 'stopped', decision: 'once', steps: [{ status: 'done' }, { status: 'stopped', reason: 'batch-time' }] }, CTX);
  assert.deepStrictEqual(later.map(o => !!o.stopped), [false, true]);
  assert.strictEqual(later[1].label, 'Stopped on “Laptop”');
  const took = screenOutcomes(steps, { status: 'stopped', decision: 'once', steps: [{ status: 'stopped', reason: 'takeover' }] }, CTX);
  assert.deepStrictEqual([took[0].stopped, took[0].label], [undefined, 'You took over on “Laptop”']);
  // A job the server stopped before the device had it ran nothing there.
  const before = screenOutcomes(steps, { status: 'stopped', reason: 'stopped-in-sleutel' }, CTX);
  assert.deepStrictEqual(before.map(o => !!o.stopped), [false, false]);
});

// A pause, or the step's kind turned Off, on the device while a step ran stops it there (PROTOCOL.md: stopped, with
// reason paused or off): it may have done part of it (a type step part of its text), so its text says it was stopped,
// never that it was not done. The device says the same of a step whose question was still open, or that had not begun
// when the pause came between two steps, so the text says it may not have been done at all, and what the user can do.
// A step that has no stopped entry (refused at its turn, a job stopped before any step, an answer that ends before it)
// keeps the texts of a pause and of Off.
test('a step that a pause or Off on the device stopped while it ran says it was stopped; one that never started keeps its text', async () => {
  const { screenOutcomes } = await run();
  const steps = [click(10, 20), typed('hello world'), shot];
  const paused = screenOutcomes(steps, { status: 'stopped', decision: null, reason: 'paused', steps: [{ status: 'done' }, { status: 'stopped', reason: 'paused' }] }, CTX);
  assert.deepStrictEqual(paused[1], { text: 'Stopped on “Laptop”: Sleutel was paused on that computer before the action ended; it may not have been done at all, or only in part. Tell the user; they can resume it there.',
    error: true, picture: null, label: 'Stopped on “Laptop”', line: 'Sleutel was paused there before the action ended', stopped: true });
  assert.deepStrictEqual([paused[0].text, paused[2].text], ['Done.', 'Not done: an earlier action in this turn failed or was not allowed.']);
  // Off names the kind of the step that met it: the mouse and keyboard for a type step, the screen for a screenshot.
  const [, off] = screenOutcomes(steps, { status: 'stopped', decision: null, reason: 'off', steps: [{ status: 'done' }, { status: 'stopped', reason: 'off' }] }, CTX);
  assert.deepStrictEqual(off, { text: 'Stopped on “Laptop”: using the mouse and keyboard was turned off on that computer before the action ended; it may not have been done at all, or only in part. Only the user can turn it on, on the device itself.',
    error: true, picture: null, label: 'Stopped on “Laptop”', line: 'Using the mouse and keyboard was turned off there before the action ended', stopped: true });
  const [seeing] = screenOutcomes([shot], { status: 'stopped', reason: 'off', steps: [{ status: 'stopped', reason: 'off' }] }, CTX);
  assert.deepStrictEqual([seeing.line, seeing.text], ['Seeing the screen was turned off there before the action ended',
    'Stopped on “Laptop”: seeing the screen was turned off on that computer before the action ended; it may not have been done at all, or only in part. Only the user can turn it on, on the device itself.']);
  // Under the mask the model knows the device by its placeholder; the step says its name.
  const [masked] = screenOutcomes([typed('x')], { status: 'stopped', reason: 'paused', steps: [{ status: 'stopped', reason: 'paused' }] }, { ...CTX, name: '⟦NAME-1⟧' });
  assert.deepStrictEqual([masked.label, masked.text], ['Stopped on “Laptop”', 'Stopped on “⟦NAME-1⟧”: Sleutel was paused on that computer before the action ended; it may not have been done at all, or only in part. Tell the user; they can resume it there.']);
  // The question was still open (the Linux client: stop_test.go TestAPauseOrOffWhileTheBatchAsksClosesTheQuestionAndSaysWhy):
  // nothing of the step was done, and the text says that may be so.
  for (const [reason, then] of [['paused', 'Tell the user; they can resume it there.'], ['off', 'Only the user can turn it on, on the device itself.']]) {
    const [asking] = screenOutcomes([typed('hi')], { status: 'stopped', decision: null, reason, steps: [{ status: 'stopped', reason }] }, CTX);
    assert.match(asking.text, /; it may not have been done at all, or only in part\. /, `${reason} while the question is open`);
    assert.ok(asking.text.endsWith(then), asking.text);
    assert.strictEqual(asking.label, 'Stopped on “Laptop”');
  }
  // Never started: the texts of a pause and of Off stay, and the step is not marked stopped.
  const NOT = {
    paused: ['Paused on “Laptop”', 'Sleutel is paused on that device', 'Not done: Sleutel is paused on the device “Laptop”. Tell the user; they can resume it there.'],
    off: ['Not allowed on “Laptop”', 'Using the mouse and keyboard is off on that device', 'Not done: using the mouse and keyboard is turned off on the device “Laptop”. Only the user can turn it on, on the device itself.'],
  };
  const said = o => [o.label, o.line, o.text, o.stopped];
  for (const reason of ['paused', 'off']) {
    const want = [...NOT[reason], undefined];
    assert.deepStrictEqual(said(screenOutcomes(steps, { status: 'refused', reason, steps: [{ status: 'done' }, { status: 'refused', reason }] }, CTX)[1]), want, `${reason}: refused at its turn`);
    assert.deepStrictEqual(said(screenOutcomes(steps.slice(1), { status: 'stopped', reason }, CTX)[0]), want, `${reason}: a job stopped before any step`);
    assert.deepStrictEqual(said(screenOutcomes(steps, { status: 'stopped', reason, steps: [{ status: 'done' }] }, CTX)[1]), want, `${reason}: an answer that ends before it`);
  }
});
