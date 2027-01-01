'use strict';
// Which addresses are private (lib/addresses.js): the egress proxy asks it about every address a host of the limited
// network points to, and the API asks its own copy (api/lib/addresses.js) about every page it reads. The runner's image
// holds runner/ only, so it keeps a copy of the API's file; the two must be the same, word for word, so that the proxy
// refuses what the API refuses. A change of one is made in both.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const RUNNER = path.join(__dirname, '..', '..', 'lib', 'addresses.js'), API = path.join(__dirname, '..', '..', '..', 'api', 'lib', 'addresses.js');

test('the runner keeps the same check of private addresses as the API, byte for byte', () => {
  assert.ok(fs.existsSync(RUNNER), 'runner/lib/addresses.js is there');
  assert.ok(fs.readFileSync(RUNNER).equals(fs.readFileSync(API)), 'runner/lib/addresses.js is a copy of api/lib/addresses.js: change both');
});

test('what the runner\'s copy gives', () => {
  const { privateIp, createSafeLookup } = require(RUNNER);
  assert.equal(typeof createSafeLookup, 'function');
  for (const ip of ['127.0.0.1', '10.0.0.1', '::1', '::ffff:7f00:1', 'fec0::1', '2002:a00:1::1', '2001:db8::1', '192.0.2.1', 'not an address']) assert.equal(privateIp(ip), true, ip);
  assert.equal(privateIp([192, 0, 7, 9].join('.')), false, 'of 192.0.x.x only 192.0.0.x and 192.0.2.x are set apart');
});
