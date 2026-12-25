'use strict';
// What the model is told about the computers of a reply (web/app/sandbox/hint.js), checked without a browser.
//   node --test test/unit/sandbox-hint.test.js
// The fixtures were recorded in the browser before a chat could have several computers (window.__sl.sandboxHint and
// the tools of the request): Default with what the server says it offers (sandbox-hint-status.txt), Quiet room with
// packages, notes and a work folder, and the shared ARTEX (the environments are in sandbox-hint-envs.txt). With one
// computer the text and the tool must stay exactly those.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const FILE = path.join(__dirname, '..', '..', 'web', 'app', 'sandbox', 'hint.js');
const load = () => import(pathToFileURL(FILE).href);
const fixture = name => fs.readFileSync(path.join(__dirname, 'fixtures', `sandbox-hint-${name}.txt`), 'utf8');
const STATUS = JSON.parse(fixture('status')), ENVS = JSON.parse(fixture('envs'));
const env = id => ENVS.find(e => e.id === id);
// What the page knows when it writes the text: the server's status, its features, and whether the privacy mask is on.
const CTX = { info: STATUS, has: f => STATUS.features.includes(f), masked: false };
// A computer as the page gives it: Default's network follows the internet setting of Settings › Computer, which was on.
const computer = (e, name) => ({ e, name: name || (e ? e.name : 'Default'), net: e ? e.net || 'none' : 'open', keys: [] });
// The tool as the Anthropic format sends it (chat/formats/anthropic.js).
const asSent = t => ({ name: t.name, description: t.description, input_schema: t.parameters });

test('one computer: the text and the tool are today\'s, byte for byte', async () => {
  const { oneHint, RUN_TOOL } = await load();
  assert.strictEqual(oneHint(computer(null), CTX), fixture('default'));
  assert.strictEqual(oneHint(computer(env('equiet')), CTX), fixture('quiet'));
  assert.strictEqual(oneHint(computer(env('artex')), CTX), fixture('artex'));
  assert.strictEqual(JSON.stringify([asSent(RUN_TOOL)]), fixture('tool'));
});
