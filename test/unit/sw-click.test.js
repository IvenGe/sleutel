'use strict';
// A click on a notification of Sleutel (the notificationclick handler of web/sw.js), checked without a browser: the
// worker runs in a context of its own, with the windows of the browser stood in for. It opens the chat in a window of
// Sleutel itself, never in another page of the same site (a shared chat under /share/), and else opens a new window.
//   node --test test/unit/*.test.js
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'web', 'sw.js'), 'utf8');
const SITE = 'https://sleutel.example';

// What the worker made, as values of this side (its objects come from a context of their own).
const plain = v => JSON.parse(JSON.stringify(v));
// The worker, with these windows open ({ url, focused }); click(chat) gives what it did, in order.
function worker(windows) {
  const handlers = {}, did = [];
  const client = w => ({ url: w.url, focused: !!w.focused, focus: async () => { did.push(['focus', w.url]); }, postMessage: m => { did.push(['tell', w.url, m]); } });
  const self = {
    addEventListener: (type, fn) => { handlers[type] = fn; },
    skipWaiting() {},
    clients: {
      matchAll: async o => { assert.deepStrictEqual(plain(o), { type: 'window', includeUncontrolled: true }); return windows.map(client); },
      openWindow: async url => { did.push(['open', url]); },
    },
  };
  vm.runInNewContext(SRC, { self, location: new URL(SITE + '/sw.js'), URL, setTimeout, clearTimeout, Promise, console });
  return async chat => {
    let work = null;
    handlers.notificationclick({ notification: { data: { chat }, close: () => did.push(['close']) }, waitUntil: p => { work = p; } });
    await work;
    return plain(did);
  };
}

test('the chat opens in the window of Sleutel, also when a shared chat of the same site has the focus', async () => {
  const click = worker([{ url: SITE + '/share/abc123', focused: true }, { url: SITE + '/' }]);
  assert.deepStrictEqual(await click('c1'), [['close'], ['focus', SITE + '/'], ['tell', SITE + '/', { type: 'open-chat', id: 'c1' }]]);
});

test('with only other pages of the site open, a new window opens the chat', async () => {
  const click = worker([{ url: SITE + '/share/abc123', focused: true }, { url: SITE + '/app/0123456789ab/main.js' }, { url: 'https://other.example/', focused: true }]);
  assert.deepStrictEqual(await click('c 2'), [['close'], ['open', '/?chat=c%202']]);
});

test('of two windows of Sleutel the one with the focus is told; a window opened at ?chat= or index.html counts', async () => {
  const two = worker([{ url: SITE + '/' }, { url: SITE + '/?chat=old', focused: true }]);
  assert.deepStrictEqual(await two('c3'), [['close'], ['focus', SITE + '/?chat=old'], ['tell', SITE + '/?chat=old', { type: 'open-chat', id: 'c3' }]]);
  const index = worker([{ url: SITE + '/index.html' }]);
  assert.deepStrictEqual(await index('c4'), [['close'], ['focus', SITE + '/index.html'], ['tell', SITE + '/index.html', { type: 'open-chat', id: 'c4' }]]);
});

test('a notification without a chat brings Sleutel to the front, or opens it', async () => {
  assert.deepStrictEqual(await worker([{ url: SITE + '/' }])(''), [['close'], ['focus', SITE + '/']]);
  assert.deepStrictEqual(await worker([])(''), [['close'], ['open', '/']]);
});
