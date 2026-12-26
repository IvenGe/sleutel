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
