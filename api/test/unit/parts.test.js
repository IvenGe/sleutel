'use strict';
// The rule of the parts of the API (server.js): none of them reads the environment, the clock or the network by
// itself. server.js hands each part what it needs, so that every part can be built on its own with stand-ins. This
// reads the source of every part in lib/ for the ways around that rule.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');

const LIB = path.join(__dirname, '..', '..', 'lib');
const AROUND = [
  [/\bprocess\.env\b/, 'reads the environment (only server.js does, and hands it to config.js)'],
  [/\bDate\.now\(|\bnew Date\(\)/, 'reads the clock (a part is handed now())'],
  [/require\(\s*['"](?:node:)?(?:http|https|http2|dns|tls|dgram)['"]\s*\)/, 'reaches the network by itself (a part is handed fetch, or http and https)'],
];

test('no part of the API reads the environment, the clock or the network by itself', () => {
  const parts = fs.readdirSync(LIB).filter(f => f.endsWith('.js')), found = [];
  assert.ok(parts.length > 10, 'the parts are where this test looks');
  for (const f of parts) {
    const source = fs.readFileSync(path.join(LIB, f), 'utf8');
    for (const [way, what] of AROUND) if (way.test(source)) found.push(`lib/${f} ${what}`);
  }
  assert.deepEqual(found, []);
});

test('server.js names no variable of the environment: it hands the environment to config.js, the one file that knows them', () => {
  const source = fs.readFileSync(path.join(LIB, '..', 'server.js'), 'utf8');
  assert.deepEqual(source.match(/process\.env(?:\.\w+|\[[^\]]*\])?/g), ['process.env']);
  assert.match(source, /readConfig\(process\.env\)/);
});
