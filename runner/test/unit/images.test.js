'use strict';
// The sandbox images this server offers (lib/images.js): the base image and every image that says it is one, how
// two images are told apart, and how long the list is kept before Docker is asked again.
const test = require('node:test');
const assert = require('node:assert/strict');
const createImages = require('../../lib/images');
const { hash } = require('../../lib/util');
const { fakeClock, fakeDocker, dockerError } = require('./fakes');

// What Docker tells about the content of an image, and the print the runner makes of it.
const content = (layers, over = {}) => ({ RootFS: { Type: 'layers', Layers: layers }, Config: { Cmd: ['bash'], Labels: {} }, Architecture: 'amd64', Os: 'linux', ...over });
const print = info => hash(JSON.stringify([info.RootFS.Layers, info.Config || null, info.Architecture || '', info.Os || ''])).slice(0, 32);
function setup({ IMAGE = 'sleutel-sandbox' } = {}) {
  const clock = fakeClock(), docker = fakeDocker({ clock });
  return { clock, docker, images: createImages({ docker, IMAGE, clock }) };
}
const label = (key, more = {}) => ({ 'sleutel.sandbox.image': key, ...more });

test('the base image is the one the server names, with what its labels say about it', async () => {
  const r = setup(), base = content(['sha256:l1', 'sha256:l2']);
  base.Config.Labels = { 'sleutel.sandbox.title': 'Python and friends', 'sleutel.sandbox.about': 'Python 3.12 with pandas.', 'sleutel.sandbox.hint': 'Use python3.' };
  r.docker.image('sha256:base', { tags: ['sleutel-sandbox:latest'], ...base });
  assert.deepEqual([...await r.images()], [['base', { key: 'base', ref: 'sleutel-sandbox', id: 'sha256:base', print: print(base), title: 'Python and friends', about: 'Python 3.12 with pandas.', hint: 'Use python3.', missing: false }]]);
  assert.deepEqual(r.docker.asked(), ['GET /images/sleutel-sandbox/json', 'GET /images/json']);
  assert.deepEqual(r.docker.calls[1].query, { filters: '{"label":["sleutel.sandbox.image"]}' });
});

test('a base image that is not installed is still in the list, marked as missing', async () => {
  const r = setup();
  assert.deepEqual([...await r.images()], [['base', { key: 'base', ref: 'sleutel-sandbox', id: '', print: '', title: 'Base', about: '', hint: '', missing: true }]]);
});

test('the name of the base image may be one of a registry, with a tag', async () => {
  const r = setup({ IMAGE: 'ghcr.io/acme/sand box:1.2' });
  await r.images();
  assert.equal(r.docker.calls[0].path, '/images/ghcr.io/acme/sand%20box%3A1.2/json', 'each part of the name is made safe for a path, the slashes stay');
});

test('every other image with the label of a sandbox image is offered under the key in that label', async () => {
  const r = setup(), dev = content(['sha256:l1', 'sha256:dev']);
  r.docker.image('sha256:base', { tags: ['sleutel-sandbox:latest'], ...content(['sha256:l1']) });
  r.docker.image('sha256:dev', { tags: ['sleutel-sandbox-dev:latest'], labels: label('dev', { 'sleutel.sandbox.title': 'Development', 'sleutel.sandbox.about': 'Compilers.', 'sleutel.sandbox.hint': 'gcc is there.' }), ...dev });
  r.docker.image('sha256:plain', { tags: ['r-base:4'], labels: label('r'), ...content(['sha256:r']) });
  r.docker.image('sha256:other', { tags: ['postgres:16'], labels: {} });
  const list = await r.images();
  assert.deepEqual([...list.keys()], ['base', 'dev', 'r']);
  assert.deepEqual(list.get('dev'), { key: 'dev', ref: 'sleutel-sandbox-dev:latest', id: 'sha256:dev', print: print(dev), title: 'Development', about: 'Compilers.', hint: 'gcc is there.' });
  assert.deepEqual([list.get('r').title, list.get('r').about, list.get('r').missing], ['r', '', undefined], 'without a title it is called by its key');
});

test('a key must be a short lower-case word, cannot be "base", and the image must have a name', async () => {
  const r = setup();
  r.docker.image('sha256:base', { tags: ['sleutel-sandbox:latest'], ...content(['sha256:l1']) });
  for (const [i, key] of ['Dev', 'has space', '-dash', 'x'.repeat(32), '../etc', 'base', ''].entries()) r.docker.image(`sha256:bad${i}`, { tags: [`image${i}:latest`], labels: label(key) });
  r.docker.image('sha256:untagged', { tags: [], labels: label('untagged') });
  r.docker.image('sha256:none', { tags: ['<none>:<none>'], labels: label('none') });
  r.docker.image('sha256:ok', { tags: ['<none>:<none>', 'good_one-2:latest'], labels: label('good_one-2') });
  r.docker.image('sha256:long', { tags: ['long:latest'], labels: label('x'.repeat(31)) });
  const list = await r.images();
  assert.deepEqual([...list.keys()], ['base', 'good_one-2', 'x'.repeat(31)]);
  assert.equal(list.get('good_one-2').ref, 'good_one-2:latest', 'its first real name');
  assert.deepEqual([list.get('base').ref, list.get('base').id], ['sleutel-sandbox', 'sha256:base'], 'an image that calls itself "base" does not take the place of the base image');
});

test('of two images with one key, the newest is offered', async () => {
  const r = setup();
  r.docker.image('sha256:new', { tags: ['dev:2'], labels: label('dev'), created: 200 });
  r.docker.image('sha256:old', { tags: ['dev:1'], labels: label('dev'), created: 100 });
  assert.equal((await r.images()).get('dev').ref, 'dev:2');
});

test('images are told apart by what is in them, not by their id', async () => {
  const r = setup(), same = content(['sha256:l1', 'sha256:l2']);
  r.docker.image('sha256:one', { tags: ['one:latest'], labels: label('one'), ...same });
  r.docker.image('sha256:two', { tags: ['two:latest'], labels: label('two'), ...same });                                   // the same image, built again
  r.docker.image('sha256:three', { tags: ['three:latest'], labels: label('three'), ...content(['sha256:l1', 'sha256:other']) });
  r.docker.image('sha256:four', { tags: ['four:latest'], labels: label('four'), ...content(['sha256:l1', 'sha256:l2'], { Config: { Cmd: ['sh'], Labels: {} } }) });
  r.docker.image('sha256:five', { tags: ['five:latest'], labels: label('five'), ...content(['sha256:l1', 'sha256:l2'], { Architecture: 'arm64' }) });
  const list = await r.images(), p = k => list.get(k).print;
  assert.equal(p('one'), p('two'));
  assert.equal(new Set(['one', 'three', 'four', 'five'].map(p)).size, 4, 'other layers, other settings or another kind of processor is another image');
  assert.equal(p('one'), print(same));
  assert.equal(p('one').length, 32);
});

test('an image whose content Docker does not tell is told apart by its id', async () => {
  const r = setup();
  r.docker.image('sha256:bare', { tags: ['bare:latest'], labels: label('bare') });                                       // Docker gives no layers
  r.docker.image('sha256:hidden', { tags: ['hidden:latest'], labels: label('hidden'), ...content(['sha256:l1']) });
  r.docker.answer('GET', '/images/sha256:hidden/json', dockerError(500, 'cannot inspect'));
  const list = await r.images();
  assert.deepEqual([list.get('bare').print, list.get('hidden').print], ['sha256:bare', 'sha256:hidden']);
});

test('what the labels say is cut at 2000 characters', async () => {
  const r = setup();
  r.docker.image('sha256:wordy', { tags: ['wordy:latest'], labels: label('wordy', { 'sleutel.sandbox.about': 'a'.repeat(3000), 'sleutel.sandbox.hint': 42 }) });
  const im = (await r.images()).get('wordy');
  assert.deepEqual([im.about.length, im.hint], [2000, '42']);
});

test('the list is kept for half a minute, then Docker is asked again', async () => {
  const r = setup();
  r.docker.image('sha256:base', { tags: ['sleutel-sandbox:latest'], ...content(['sha256:l1']) });
  const first = await r.images(); r.docker.forget();
  r.docker.image('sha256:dev', { tags: ['dev:latest'], labels: label('dev') });
  r.clock.tick(29999);
  assert.equal(await r.images(), first);
  assert.deepEqual(r.docker.asked(), []);
  r.clock.tick(1);
  assert.deepEqual([...(await r.images()).keys()], ['base', 'dev']);
});

test('when Docker cannot list the images, only the base image is offered', async () => {
  const r = setup();
  r.docker.image('sha256:base', { tags: ['sleutel-sandbox:latest'], ...content(['sha256:l1']) });
  r.docker.image('sha256:dev', { tags: ['dev:latest'], labels: label('dev') });
  r.docker.answer('GET', '/images/json', dockerError(500, 'Docker is restarting'));
  assert.deepEqual([...(await r.images()).keys()], ['base']);
});
