'use strict';
// What install.sh does and says about Claude for everyone who can sign in ("Claude included" in the README).
//   node --test test/install/claude.test.js
// The vhost it writes has nothing for Claude: the API's own road is under /api/, which that vhost already routes. At
// the end of a run it says whether the site includes Claude, and how: by a hand-made /anthropic/ route of the vhost
// (the page tries that one first), by the key of the site (SITE_ANTHROPIC_KEY), or not at all.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { world } = require('./lib');

const said = r => (r.out.match(/^ {2}Claude: .*$/m) || [''])[0].trim();
const SITE_KEY = ['sk', 'ant', 'key-of-the-site'].join('-');          // made up, and put together here: no file holds a key-shaped literal

test('a run says whether this site includes Claude, from the key of the site or a hand-made route, and never prints the key', { timeout: 300000 }, async () => {
  const w = world();
  try {
    let r = await w.install(['aud-1']);
    assert.equal(r.code, 0, r.out);
    assert.equal(said(r), 'Claude: not included; everyone needs an Anthropic key of their own (to include it, see "Claude included" in the README)');
    assert.doesNotMatch(fs.readFileSync(w.conf, 'utf8'), /location \/anthropic\//, 'the vhost of install.sh needs nothing for Claude');

    fs.writeFileSync(path.join(w.etc, 'api.env'), 'SITE_ANTHROPIC_KEY=' + SITE_KEY + '\n', { mode: 0o600 });
    r = await w.install([]);
    assert.equal(r.code, 0, r.out);
    assert.equal(said(r), 'Claude: included for everyone who can sign in, with the key of the site (SITE_ANTHROPIC_KEY)');
    assert.ok(w.state().containers.sleutel_api.env.includes('SITE_ANTHROPIC_KEY=' + SITE_KEY));
    assert.ok(!r.out.includes(SITE_KEY), 'the run never prints the key');

    // A route somebody added to the vhost by hand stays, and the page uses it first.
    const vhost = fs.readFileSync(w.conf, 'utf8');
    fs.writeFileSync(w.conf, vhost.replace('    location /api/ {', '    location /anthropic/ {\n        proxy_pass https://api.anthropic.com/;\n    }\n    location /api/ {'));
    r = await w.install([]);
    assert.equal(r.code, 0, r.out);
    assert.equal(said(r), 'Claude: included through the hand-made /anthropic/ route of the vhost (the page uses it before SITE_ANTHROPIC_KEY)');
    assert.match(fs.readFileSync(w.conf, 'utf8'), /location \/anthropic\/ \{/);

    // Taking the key away the way the README says: an empty value in the file.
    fs.writeFileSync(w.conf, vhost);
    fs.writeFileSync(path.join(w.etc, 'api.env'), 'SITE_ANTHROPIC_KEY=\n', { mode: 0o600 });
    r = await w.install([]);
    assert.equal(r.code, 0, r.out);
    assert.match(said(r), /^Claude: not included/);
  } finally { w.remove(); }
});
