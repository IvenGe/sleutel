'use strict';
// Which sandboxes and workspaces there are and whose they are (lib/inventory.js): what Docker is asked, and that a
// user only gets to their own.
const test = require('node:test');
const assert = require('node:assert/strict');
const createInventory = require('../../lib/inventory');
const { fakeDocker, dockerError } = require('./fakes');

const ANN = 'aaaaaaaa1111', BOB = 'bbbbbbbb2222', A1 = 'sbx-000000000000000000a1', B1 = 'sbx-000000000000000000b1';
// Ann and Bob each have a sandbox with a workspace on disk. There is also a container that is not a sandbox.
function setup() {
  const docker = fakeDocker();
  for (const [name, owner] of [[A1, ANN], [B1, BOB]]) { docker.box(name, { labels: { 'sleutel.owner': owner } }); for (const s of ['ws', 'home']) docker.volume(`${name}-${s}`, { 'sleutel.owner': owner }); }
  docker.containers.set('sleutel_api', { Id: 'id-of-api', name: 'sleutel_api', Labels: {}, running: true });
  return { docker, ...createInventory({ docker }) };
}
const names = cs => cs.map(c => c.Names[0].slice(1));

test('the sandboxes of one user, or of everybody: found by the labels the runner gives them, stopped ones too', async () => {
  const r = setup();
  assert.deepEqual(names(await r.list(ANN)), [A1]);
  assert.deepEqual(names(await r.list()), [A1, B1], 'other containers on the server are not sandboxes');
  assert.deepEqual(r.docker.calls, [
    { method: 'GET', path: '/containers/json', query: { all: '1', filters: `{"label":["sleutel.sandbox=1","sleutel.owner=${ANN}"]}` }, body: undefined },
    { method: 'GET', path: '/containers/json', query: { all: '1', filters: '{"label":["sleutel.sandbox=1"]}' }, body: undefined }]);
});

test('the volumes of workspaces, of one user or of everybody', async () => {
  const r = setup();
  assert.deepEqual((await r.volumes(BOB)).map(v => v.Name), [`${B1}-ws`, `${B1}-home`]);
  assert.equal((await r.volumes()).length, 4);
  assert.deepEqual(r.docker.calls.map(c => [c.path, c.query]), [['/volumes', { filters: `{"label":["sleutel.sandbox=1","sleutel.owner=${BOB}"]}` }], ['/volumes', { filters: '{"label":["sleutel.sandbox=1"]}' }]]);
  r.docker.answer('GET', '/volumes', { Volumes: null });                 // what Docker says when there are none
  assert.deepEqual(await r.volumes(ANN), []);
});

test('a sandbox of the user is given with what Docker knows about it', async () => {
  const r = setup(), info = await r.owned(ANN, A1);
  assert.deepEqual([info.Name, info.Config.Labels['sleutel.owner'], info.State.Running], ['/' + A1, ANN, true]);
});

test('the sandbox of somebody else looks exactly like one that is not there', async () => {
  const r = setup(), is = (code, message) => e => { assert.deepEqual([e.code, e.message], [code, message]); return true; };
  await assert.rejects(r.owned(ANN, B1), is(404, 'not found'));
  await assert.rejects(r.owned(ANN, 'sbx-00000000000000000000'), is(404, 'not found'));
  await assert.rejects(r.owned(undefined, A1), is(404, 'not found'));
});

test('only the name of a sandbox is ever put in a request to Docker', async () => {
  const r = setup();
  for (const box of [undefined, null, '', 'sleutel_api', 'sbx-short', A1 + '/json?x', A1.toUpperCase(), 42, [A1, B1]])
    await assert.rejects(r.owned(ANN, box), e => { assert.deepEqual([e.code, e.message], [400, 'box']); return true; }, String(box));
  assert.deepEqual(r.docker.calls, []);
});

test('when Docker cannot be asked, that is not "not found"', async () => {
  const r = setup();
  r.docker.answer('GET', `/containers/${A1}/json`, dockerError(500, 'Docker is restarting'));
  await assert.rejects(r.owned(ANN, A1), { status: 500 });
  r.docker.answer('GET', '/containers/json', dockerError(500, 'Docker is restarting'));
  await assert.rejects(r.list(ANN), { status: 500 });
});
