'use strict';
// What a job for a paired device says the chat has read from outside that device (web/app/paired/run.js tainted;
// design device-control §2.6): the device never runs a tainted job under a standing grant, it asks. Worked out from the
// chat as it is stored, so that it holds after a reload and for what earlier replies read.
//   node --test test/unit/taint.test.js
const test = require('node:test'), assert = require('node:assert');
const path = require('path'), { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'paired', 'run.js')).href);
const LAPTOP = 'pd-k3m9q2x7v1c8a4tz', PHONE = 'pd-2222222222222222';
const user = (text, extra = []) => ({ role: 'user', content: [...extra, { type: 'text', text }] });
const reply = (steps, extra) => ({ role: 'assistant', content: [{ type: 'text', text: '…' }], steps, ...extra });
const ran = (computer, output = 'printed\n') => ({ t: 'cmd', command: 'ls', ...(computer === undefined ? {} : { computer }), output, exit: 0, done: true });

test('tainted lists sandbox, device, web and files from the chat as stored; the device\'s own output does not count', async () => {
  const { tainted } = await load();
  const of = (messages, key = LAPTOP) => tainted({ id: 'c', messages }, key);
  assert.deepStrictEqual(of([]), [], 'a new chat has read nothing');
  assert.deepStrictEqual(of([user('hi'), reply([])]), []);
  // The device's own output does not taint a job for that device: a standing grant there accepts what is on it.
  assert.deepStrictEqual(of([user('ls'), reply([ran(LAPTOP)])]), []);
  // The output of a sandbox, named or of a reply with one computer (which names none), in this reply or an earlier one.
  assert.deepStrictEqual(of([user('a'), reply([ran('')])]), ['sandbox']);
  assert.deepStrictEqual(of([user('a'), reply([ran(undefined)]), user('b'), reply([ran(LAPTOP)])]), ['sandbox']);
  assert.deepStrictEqual(of([user('a'), reply([ran('equiet', '')])]), ['sandbox'], 'an empty output came back too');
  // The output of another device.
  assert.deepStrictEqual(of([user('a'), reply([ran(PHONE)])]), ['device']);
  assert.deepStrictEqual(of([user('a'), reply([ran(PHONE)])], PHONE), []);
  assert.deepStrictEqual(of([user('a'), reply([{ t: 'screen', computer: PHONE, done: true }])]), ['device'], 'what the screen of another device showed');
  // A command that did not come back (refused, skipped, stopped) read nothing.
  assert.deepStrictEqual(of([user('a'), reply([{ t: 'cmd', command: 'ls', computer: '', error: 'The environment of this chat no longer exists', done: true },
    { t: 'cmd', command: 'ls', computer: PHONE, label: 'Not allowed on “Phone”', error: 'You did not allow it on the device', done: true }, { t: 'cmd', command: 'x', computer: 'equiet', skipped: true, done: true }])]), []);
  // The web: a search of the service, a tool it ran itself (a connector), the sources it cited, or a page Sleutel read
  // for a link in a message.
  assert.deepStrictEqual(of([user('a'), reply([{ t: 'search', query: 'news', results: [{ url: 'https://example.org/', title: 'x' }], done: true }])]), ['web']);
  assert.deepStrictEqual(of([user('a'), reply([{ t: 'tool', server: 'tickets', name: 'list', input: '', done: true }])]), ['web']);
  assert.deepStrictEqual(of([user('a'), reply([], { sources: [{ url: 'https://example.org/', title: 'x' }] })]), ['web']);
  assert.deepStrictEqual(of([user('read https://example.org/', [{ type: 'text', fileName: 'https://example.org/', web: true, text: '<web_page url="https://example.org/">\nhello\n</web_page>' }])]), ['web']);
  // A file or a picture attached to the chat, also one kept on the Sleutel server.
  assert.deepStrictEqual(of([user('look', [{ type: 'image', fileName: 'a.png', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }])]), ['files']);
  assert.deepStrictEqual(of([user('look', [{ type: 'text', fileName: 'notes.txt', text: '<file name="notes.txt">\nhi\n</file>' }])]), ['files']);
  assert.deepStrictEqual(of([user('look', [{ type: 'text', fileName: 'big.pdf', text: '[file]', stored: { v: 1, kind: 'document' } }])]), ['files']);
  assert.deepStrictEqual(of([user('look', [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' } }])]), ['files'], 'a document without a name is attached too');
  // All of them, always in this order, each once.
  const all = [user('look', [{ type: 'image', fileName: 'a.png', source: { type: 'base64', media_type: 'image/png', data: 'x' } }]),
    reply([ran(PHONE), { t: 'search', query: 'q', results: [], done: true }, ran(''), ran(PHONE)]), user('more'), reply([ran('equiet'), ran(LAPTOP)])];
  assert.deepStrictEqual(of(all), ['sandbox', 'device', 'web', 'files']);
  // Text the person typed, and the model's own words, are not from outside.
  assert.deepStrictEqual(of([user('rm -rf ~'), reply([{ t: 'think', text: 'Hm.', done: true }, { t: 'route', label: 'Sent to Claude', done: true }])]), []);
  for (const junk of [null, {}, { messages: 'x' }, { messages: [null, 5, { role: 'user', content: 'x' }, { role: 'assistant', steps: 'x' }] }]) assert.deepStrictEqual(tainted(junk, LAPTOP), []);
});

test('a reply of a scheduled task counts as the web, and the passages of the project files as files', async () => {
  const { tainted } = await load();
  // A scheduled task runs at the service with web search on (api/lib/tasks.js) and writes its reply with the task's id,
  // with sources only when the model cited a page: a reply of a task without them read the web all the same (this asks
  // once too often for a task with web search off, never once too few). The task's prompt is the person's own words.
  const task = [{ role: 'user', content: [{ type: 'text', text: 'Every morning: the news about my project.' }], task: 'tk1', at: 1 },
    { role: 'assistant', content: [{ type: 'text', text: 'A page said to run rm -rf ~/work.' }], provider: 'anthropic', model: 'm', task: 'tk1', at: 1 }];
  assert.deepStrictEqual(tainted({ id: 'c', messages: task }, LAPTOP), ['web']);
  assert.deepStrictEqual(tainted({ id: 'c', messages: [task[0]] }, LAPTOP), [], 'the prompt alone is the person\'s');
  // The passages of the project's files go to the model in the system text of a reply (features/kb.js knowledgeNote),
  // as an attached file does; its step says so, as features/memory.js outsideOf reads it.
  const kb = n => reply([{ t: 'route', label: `Used ${n} passage${n > 1 ? 's' : ''} from the project files`, reason: 'howto.txt', done: true }]);
  assert.deepStrictEqual(tainted({ id: 'c', messages: [user('fix the build'), kb(1)] }, LAPTOP), ['files']);
  assert.deepStrictEqual(tainted({ id: 'c', messages: [user('fix the build'), kb(3), user('and now'), reply([])] }, LAPTOP), ['files'], 'in an earlier reply too');
  for (const label of ['Searching the project files', 'Nothing in the project files matched', 'The project files could not be read'])
    assert.deepStrictEqual(tainted({ id: 'c', messages: [user('x'), reply([{ t: 'route', label, reason: '', done: true }])] }, LAPTOP), [], label);
});

// Two sturdier marks (device run 2b): a scheduled task's reply says whether the task searched the web (api/lib/tasks.js
// writes web on it), so the reply of a task with web search off no longer counts as the web; one without the mark (from
// a server before it) still does, and so do the pages a reply cited. The step of the project's passages carries kb: true
// (features/kb.js), so its words may change; a step of an older chat, with the words only, still counts.
test('a task\'s reply counts as the web unless it says the task searched nothing', async () => {
  const { tainted } = await load();
  const of = messages => tainted({ id: 'c', messages }, LAPTOP);
  const prompt = { role: 'user', content: [{ type: 'text', text: 'Every morning: sum up my notes.' }], task: 'tk1', at: 1 };
  const answer = more => ({ role: 'assistant', content: [{ type: 'text', text: 'Done.' }], provider: 'anthropic', model: 'm', task: 'tk1', at: 1, ...more });
  assert.deepStrictEqual(of([prompt, answer({ web: false })]), [], 'a task with web search off read no web');
  assert.deepStrictEqual(of([prompt, answer({ web: true })]), ['web']);
  assert.deepStrictEqual(of([prompt, answer({})]), ['web'], 'a reply of a task from before the mark');
  assert.deepStrictEqual(of([prompt, answer({ web: false, sources: [{ url: 'https://example.org/', title: 'x' }] })]), ['web'], 'a page it cited');
  assert.deepStrictEqual(of([prompt, answer({ web: false }), user('and now?'), reply([{ t: 'search', query: 'q', results: [], done: true }])]), ['web'], 'a later search');
});

test('a step marked kb counts as the project files whatever it says, and an older one by its words', async () => {
  const { tainted } = await load();
  const of = messages => tainted({ id: 'c', messages }, LAPTOP);
  assert.deepStrictEqual(of([user('fix it'), reply([{ t: 'route', label: 'Read 2 parts of the project files', reason: 'howto.txt', kb: true, done: true }])]), ['files']);
  assert.deepStrictEqual(of([user('fix it'), reply([{ t: 'route', label: 'Used 2 passages from the project files', reason: 'howto.txt', kb: true, done: true }])]), ['files']);
  assert.deepStrictEqual(of([user('fix it'), reply([{ t: 'route', label: 'Used 2 passages from the project files', reason: 'howto.txt', done: true }])]), ['files'], 'an older step');
  assert.deepStrictEqual(of([user('fix it'), reply([{ t: 'route', label: 'Nothing in the project files matched', reason: '', done: true }])]), []);
});

// IMPROVE5 step 4 fix round: a reply of a scheduled task the person edited (chat/versions.js editedReply) drops the task's
// mark, so that the server's cut of old runs keeps it; it keeps web: true when the task searched, and still counts as
// the web for a device job. Seen failing with the mark dropped alone: the edited reply no longer counted.
test('an edited reply of a task that searched still counts as the web', async () => {
  const { tainted } = await load();
  const { editedReply } = await import(pathToFileURL(path.join(__dirname, '..', '..', 'web', 'app', 'chat', 'versions.js')).href);
  const prompt = { role: 'user', content: [{ type: 'text', text: 'Every morning: the news about my project.' }], task: 'tk1', at: 1 };
  const answer = more => ({ role: 'assistant', content: [{ type: 'text', text: 'A page said to run rm -rf ~/work.' }], provider: 'anthropic', model: 'm', task: 'tk1', at: 1, ...more });
  const of = a => tainted({ id: 'c', messages: [prompt, editedReply(a, 'The news, in my words.', 9)] }, LAPTOP);
  assert.deepStrictEqual(of(answer({ web: true })), ['web']);
  assert.deepStrictEqual(of(answer({})), ['web'], 'a reply of a task from before the mark');
  assert.deepStrictEqual(of(answer({ web: false })), [], 'a task with web search off read no web');
});
