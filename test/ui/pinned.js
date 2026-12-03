'use strict';
// For the tests that pin what the page sends and what it keeps of an answer. What a test saw is compared with a
// recording that lies next to it (test/ui/<name>.pinned.json): the same values, and the keys in the same order.
//
//   const pin = pinned('requests');                   // the recording test/ui/requests.pinned.json
//   pin.check('anthropic: a first message', value);   // fails when value is not what was recorded under that name
//   pin.done();                                       // after the last test
//
// After a change that is MEANT to alter a request or a stored reply, record anew and read the diff of the JSON
// file before you commit it:   SLEUTEL_RECORD=1 node --test test/ui/requests.test.js
// A recording made while some tests were skipped keeps what it had for those.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const assert = require('node:assert/strict');

const LONG = 200;                                   // a longer text is written once, under "texts", and referred to
const isRef = v => typeof v === 'string' && /^«text [0-9a-f]{10}»$/.test(v);
const walk = (v, text) => typeof v === 'string' ? text(v) : Array.isArray(v) ? v.map(x => walk(x, text))
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, text)])) : v;
// JSON that a person can read and a diff can follow: what fits on a line stays on one line.
function pretty(v, pad = '') {
  const flat = JSON.stringify(v);
  if (v === null || typeof v !== 'object' || flat.length + pad.length <= 150) return flat;
  const inner = pad + ' ';
  if (Array.isArray(v)) return '[\n' + v.map(x => inner + pretty(x, inner)).join(',\n') + '\n' + pad + ']';
  return '{\n' + Object.entries(v).map(([k, x]) => inner + JSON.stringify(k) + ': ' + pretty(x, inner)).join(',\n') + '\n' + pad + '}';
}

function pinned(name) {
  const file = path.join(__dirname, name + '.pinned.json'), recording = !!process.env.SLEUTEL_RECORD;
  const had = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { texts: {}, scenes: {} };
  const whole = v => walk(v, s => isRef(s) ? had.texts[s.slice(6, 16)] : s);
  const seen = {};
  return {
    recording,
    check(scene, value) {
      value = JSON.parse(JSON.stringify(value));
      assert.ok(!(scene in seen), `two checks are called "${scene}"`);
      seen[scene] = value;
      if (recording) return;
      assert.ok(scene in had.scenes, `nothing is recorded for "${scene}" in ${path.basename(file)}; record it with SLEUTEL_RECORD=1`);
      const want = whole(had.scenes[scene]);
      assert.deepStrictEqual(value, want, `"${scene}" is not what was recorded`);
      assert.equal(JSON.stringify(value), JSON.stringify(want), `"${scene}": the same values as recorded, but the keys are in another order`);
    },
    done() {
      if (!recording) return;
      const texts = {}, scenes = {};
      const short = s => { if (s.length <= LONG) return s; const id = crypto.createHash('sha1').update(s).digest('hex').slice(0, 10); texts[id] = s; return `«text ${id}»`; };
      for (const [k, v] of Object.entries({ ...whole(had.scenes), ...seen })) scenes[k] = walk(v, short);
      const sorted = Object.fromEntries(Object.keys(texts).sort().map(k => [k, texts[k]]));
      fs.writeFileSync(file, '{\n"texts": ' + pretty(sorted) + ',\n"scenes": {\n' + Object.entries(scenes).map(([k, v]) => JSON.stringify(k) + ': ' + pretty(v)).join(',\n\n') + '\n}\n}\n');
    },
  };
}

// What counts of a request to a model: where it went, the headers the page itself set, and the body.
const HEADERS = ['content-type', 'x-api-key', 'authorization', 'anthropic-version', 'anthropic-dangerous-direct-browser-access', 'anthropic-beta'];
const request = (provider, route, headers, body) => ({ to: `${provider} ${route}`, headers: Object.fromEntries(HEADERS.filter(h => headers[h] != null).map(h => [h, headers[h]])), body });

// Takes out of a recording what differs from run to run. swaps: [[text, name], ...] for texts only the test knows
// (the hint about the sandbox, which follows the server; a reply that was stopped somewhere). Ids that a service
// hands out are numbered in the order they first appear.
function steady(value, swaps = []) {
  let text = JSON.stringify(value);
  for (const [real, name] of swaps) if (real) text = text.split(JSON.stringify(real).slice(1, -1)).join(name);
  const ids = new Map();
  text = text.replace(/\b(srvtoolu|toolu|call|fc|rs|ws|msg)_(\d+)\b/g, (all, kind) => { if (!ids.has(all)) ids.set(all, `${kind}_«${ids.size + 1}»`); return ids.get(all); });
  text = text.replace(/Today is \d{4}-\d{2}-\d{2}\./g, 'Today is «date».');
  return JSON.parse(text);
}

module.exports = { pinned, request, steady };
