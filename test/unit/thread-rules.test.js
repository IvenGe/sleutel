'use strict';
// Rules of the conversation on screen that a browser does not see, checked without one.
//   node --test test/unit/*.test.js
// The general parts of a message (web/app/ui/message.js, ui/message-parts.js) know no feature and never ask which
// service wrote a reply: what a feature adds to a message arrives as a list from main.js, and what differs per
// service is a fact of that service in core/providers.js.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');

const ROOT = path.join(__dirname, '..', '..'), APP = path.join(ROOT, 'web', 'app');
const source = f => fs.readFileSync(path.join(APP, f), 'utf8');

test('the general parts of a message name no field of the work plan and ask no service which one it is', () => {
  for (const f of ['ui/message.js', 'ui/message-parts.js']) {
    const src = source(f);
    assert.doesNotMatch(src, /\bplanStep\b/, `${f} knows the steps of a work plan; features/plan.js hands that over`);
    assert.doesNotMatch(src, /provider\b[^;\n]*?[!=]==?\s*'/, `${f} compares the service of a reply with a name; read a fact of PROVIDERS instead`);
  }
});

test('what a reply shows of its service: only a local model runs on the computer, only Claude has a length setting', async () => {
  const { PROVIDERS } = await import(pathToFileURL(path.join(APP, 'core', 'providers.js')));
  const having = field => Object.keys(PROVIDERS).filter(p => PROVIDERS[p][field]);
  assert.deepStrictEqual(having('onDevice'), ['local']);
  assert.deepStrictEqual(having('lengthSetting'), ['anthropic']);
  // The note under a reply that was cut off names the setting as Settings shows it.
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, new RegExp(`<label[^>]* for="fMax"[^>]*>${PROVIDERS.anthropic.lengthSetting}[,<]`));
});
